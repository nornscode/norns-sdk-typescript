import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  defineAgent,
  NornsApiError,
  NornsClient,
  NornsTimeoutError,
  NotFoundError,
  StreamClosedError,
  type StreamEvent,
} from "../src/index.js";
import { FakeWebSocket, fakeNornsApi, waitFor } from "./fakes.js";

const bot = {
  id: 7,
  name: "support-bot",
  model: "claude-sonnet-5",
  inserted_at: "2026-10-15T00:00:00Z",
};

function makeClient(api = fakeNornsApi([bot])) {
  const client = new NornsClient({
    url: "http://norns.test/",
    apiKey: "nrn_test",
    fetch: api.fetch,
    transport: FakeWebSocket,
    socketOptions: {
      heartbeatIntervalMs: 60_000,
      reconnectAfterMs: () => 10,
      rejoinAfterMs: () => 10,
    },
  });
  return { client, api };
}

describe("NornsClient configuration", () => {
  it("falls back to the environment and strips a trailing slash", () => {
    process.env.NORNS_URL = "http://env.test/";
    process.env.NORNS_API_KEY = "nrn_env";
    try {
      expect(new NornsClient().url).toBe("http://env.test");
    } finally {
      delete process.env.NORNS_URL;
      delete process.env.NORNS_API_KEY;
    }
  });

  it("refuses to start without a URL or key", () => {
    const url = process.env.NORNS_URL;
    const key = process.env.NORNS_API_KEY;
    delete process.env.NORNS_URL;
    delete process.env.NORNS_API_KEY;
    try {
      expect(() => new NornsClient({ apiKey: "k" })).toThrow(/NORNS_URL/);
      expect(() => new NornsClient({ url: "http://x" })).toThrow(/NORNS_API_KEY/);
    } finally {
      if (url !== undefined) process.env.NORNS_URL = url;
      if (key !== undefined) process.env.NORNS_API_KEY = key;
    }
  });
});

describe("agents", () => {
  it("lists and resolves by name or id", async () => {
    const { client } = makeClient();
    expect((await client.agents.list()).map((a) => a.name)).toEqual(["support-bot"]);
    expect((await client.agents.get("support-bot")).id).toBe(7);
    expect((await client.agents.get(7)).name).toBe("support-bot");
    await expect(client.agents.get("nope")).rejects.toBeInstanceOf(NotFoundError);
    await expect(client.agents.get(99)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("sends the bearer token", async () => {
    let auth: string | null = null;
    const client = new NornsClient({
      url: "http://x",
      apiKey: "nrn_secret",
      fetch: (async (_input: unknown, init?: RequestInit) => {
        auth = new Headers(init?.headers).get("authorization");
        return new Response('{"data":[]}', { status: 200 });
      }) as typeof fetch,
    });
    await client.agents.list();
    expect(auth).toBe("Bearer nrn_secret");
  });
});

describe("sendMessage", () => {
  it("posts the message and returns the run id at once", async () => {
    const { client, api } = makeClient();
    const result = await client.sendMessage("support-bot", "Hello", {
      conversationKey: "slack:U1",
    });
    expect(result).toEqual({
      runId: 100,
      status: "accepted",
      output: null,
      conversationKey: "slack:U1",
      isWaiting: false,
      isSuperseded: false,
      waitingFor: null,
    });
    const post = api.requests.find((r) => r.method === "POST");
    expect(post?.path).toBe("/api/v2/subagents/7/messages");
    expect(post?.body).toEqual({ content: "Hello", conversation_key: "slack:U1" });
  });

  it("with wait, polls until the run completes", async () => {
    const { client, api } = makeClient();
    const pending = client.sendMessage(7, "Hello", { wait: true, timeoutMs: 5000 });
    await waitFor(() => api.runs.size === 1);
    const run = api.runs.get(100) as Record<string, unknown>;
    setTimeout(() => Object.assign(run, { status: "completed", output: "Hi there" }), 50);
    const result = await pending;
    expect(result.status).toBe("completed");
    expect(result.output).toBe("Hi there");
  });

  it("with wait, stops when the agent parks on a question", async () => {
    const { client, api } = makeClient();
    const pending = client.sendMessage(7, "Book it", { wait: true });
    await waitFor(() => api.runs.size === 1);
    Object.assign(api.runs.get(100) as object, {
      status: "waiting",
      waiting_for: {
        question: "7pm or 8pm?",
        tool_call_id: "tc_1",
        asked_at: "2026-10-15T00:00:01Z",
      },
    });
    const result = await pending;
    expect(result.isWaiting).toBe(true);
    expect(result.waitingFor).toEqual({
      question: "7pm or 8pm?",
      toolCallId: "tc_1",
      askedAt: "2026-10-15T00:00:01Z",
    });

    await client.runs.reply(100, "7pm");
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/runs/100/reply",
      body: { answer: "7pm" },
    });
  });

  it("with wait, times out", async () => {
    const { client } = makeClient();
    await expect(
      client.sendMessage(7, "Hello", { wait: true, timeoutMs: 30 }),
    ).rejects.toBeInstanceOf(NornsTimeoutError);
  });
});

describe("runs", () => {
  it("parses a run into camelCase", async () => {
    const { client, api } = makeClient();
    api.runs.set(1, {
      id: 1,
      subagent_id: 7,
      conversation_id: 3,
      parent_run_id: null,
      status: "completed",
      trigger_type: "message",
      input: { user_message: "hi" },
      output: "done",
      waiting_for: null,
      input_tokens: 12,
      output_tokens: 3,
      cost: { usd: "0.0012", unpriced: false },
      inserted_at: "a",
      updated_at: "b",
    });
    const run = await client.runs.get(1);
    expect(run).toMatchObject({
      id: 1,
      agentId: 7,
      conversationId: 3,
      status: "completed",
      output: "done",
      waitingFor: null,
      inputTokens: 12,
      cost: { usd: "0.0012", unpriced: false },
      insertedAt: "a",
      updatedAt: "b",
    });
  });

  it("filters the list by status and agent", async () => {
    const { client, api } = makeClient();
    api.runs.set(1, { id: 1, subagent_id: 7, status: "waiting", inserted_at: "a" });
    api.runs.set(2, { id: 2, subagent_id: 8, status: "waiting", inserted_at: "a" });
    api.runs.set(3, { id: 3, subagent_id: 7, status: "completed", inserted_at: "a" });
    expect((await client.runs.list({ status: "waiting", agentId: 7 })).map((r) => r.id)).toEqual([
      1,
    ]);
    // The server does the filtering; the params go on the wire.
    expect(api.requests.at(-1)?.path).toBe("/api/v2/runs");
    expect(api.requests.at(-1)?.query).toBe("?limit=50&status=waiting&subagent_id=7");

    await client.runs.list();
    expect(api.requests.at(-1)?.query).toBe("?limit=50");
  });

  it("surfaces API errors with their message", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/runs/5/reply", [
      { status: 409, body: { error: "run is not waiting for input" } },
    ]);
    const err = await client.runs.reply(5, "x").catch((e) => e);
    expect(err).toBeInstanceOf(NornsApiError);
    expect(err.status).toBe(409);
    expect(err.message).toContain("run is not waiting for input");
  });
});

describe("stream", () => {
  beforeEach(() => FakeWebSocket.reset());
  afterEach(() => FakeWebSocket.reset());

  it("joins the agent channel and yields this run's events until it completes", async () => {
    const { client } = makeClient();
    const seen: StreamEvent[] = [];
    const done = (async () => {
      for await (const event of client.stream("support-bot", "Research this")) seen.push(event);
    })();

    await waitFor(
      () =>
        FakeWebSocket.instances.length === 1 && FakeWebSocket.last.events().includes("phx_join"),
    );
    const ws = FakeWebSocket.last;
    expect(ws.url).toContain("/socket/websocket?token=nrn_test&vsn=2.0.0");
    expect(ws.sent[0]?.[2]).toBe("agent:7");
    expect(ws.sent[0]?.[4]).toEqual({ run_id: 100 });

    ws.push("agent_started", { run_id: 100, subagent_id: 7 }, "agent:7");
    ws.push("tool_call", { run_id: 999, subagent_id: 7, name: "other" }, "agent:7");
    ws.push("completed", { run_id: 100, subagent_id: 7, output: "Found it" }, "agent:7");
    await done;

    expect(seen.map((e) => e.type)).toEqual(["agent_started", "completed"]);
    expect(seen[1]?.data).toMatchObject({ output: "Found it" });
    expect(ws.closed).toBe(true);
  });

  it("fails when the socket closes before the run finishes", async () => {
    const { client } = makeClient();
    const iterate = (async () => {
      for await (const _ of client.stream(7, "x")) {
        // nothing
      }
    })();
    await waitFor(() => FakeWebSocket.instances.length === 1);
    FakeWebSocket.last.drop();
    await expect(iterate).rejects.toBeInstanceOf(StreamClosedError);
  });

  it("stops on an idle timeout", async () => {
    const { client } = makeClient();
    const iterate = (async () => {
      for await (const _ of client.stream(7, "x", { idleTimeoutMs: 30 })) {
        // nothing
      }
    })();
    await expect(iterate).rejects.toBeInstanceOf(NornsTimeoutError);
  });

  it("watches an existing run", async () => {
    const { client, api } = makeClient();
    api.runs.set(42, { id: 42, subagent_id: 7, status: "running", inserted_at: "a" });
    const seen: string[] = [];
    const done = (async () => {
      for await (const event of client.runs.watch(42)) seen.push(event.type);
    })();
    await waitFor(
      () =>
        FakeWebSocket.instances.length === 1 && FakeWebSocket.last.events().includes("phx_join"),
    );
    FakeWebSocket.last.push("error", { run_id: 42, subagent_id: 7, error: "boom" }, "agent:7");
    await done;
    expect(seen).toEqual(["error"]);
  });
});

describe("new core features", () => {
  it("sends source, inputPolicy and originRunId with a message", async () => {
    const { client, api } = makeClient();
    await client.sendMessage(7, "Hi", { source: "web", inputPolicy: "steer", originRunId: 3 });
    const post = api.requests.find((r) => r.method === "POST");
    expect(post?.body).toEqual({
      content: "Hi",
      source: "web",
      input_policy: "steer",
      origin_run_id: 3,
    });
  });

  it("drops an originRunId the server refuses and sends again", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/subagents/7/messages", [
      { status: 422, body: { error: { origin_run_id: ["is in another agent"] } } },
    ]);
    const result = await client.sendMessage(7, "Hi", { originRunId: 3 });
    expect(result.runId).toBe(100);
    const posts = api.requests.filter((r) => r.method === "POST");
    expect(posts[1]?.body).toEqual({ content: "Hi" });
  });

  it("with wait, follows a superseded run to the run that answers", async () => {
    const { client, api } = makeClient();
    const pending = client.sendMessage(7, "Hello", { wait: true, timeoutMs: 5000 });
    await waitFor(() => api.runs.size === 1);
    api.runs.set(101, {
      id: 101,
      subagent_id: 7,
      status: "completed",
      output: "Both answered",
      inserted_at: "2026-10-15T00:00:00Z",
    });
    Object.assign(api.runs.get(100) as object, {
      status: "superseded",
      superseded_by_run_id: 101,
    });
    const result = await pending;
    expect(result.runId).toBe(101);
    expect(result.output).toBe("Both answered");
    expect(result.isSuperseded).toBe(false);
  });

  it("with wait, stops on an interrupted run with no successor", async () => {
    const { client, api } = makeClient();
    const pending = client.sendMessage(7, "Hello", { wait: true, timeoutMs: 5000 });
    await waitFor(() => api.runs.size === 1);
    Object.assign(api.runs.get(100) as object, { status: "superseded" });
    const result = await pending;
    expect(result.isSuperseded).toBe(true);
  });

  it("reads caller, outcomes and supersededByRunId on a run, and filters by outcome", async () => {
    const { client, api } = makeClient();
    api.runs.set(5, {
      id: 5,
      subagent_id: 7,
      status: "completed",
      caller: { kind: "api", id: "pls-web" },
      outcomes: [
        { sequence: 9, label: "good", score: 1, by: { kind: "api" }, inserted_at: "2026-12-16" },
      ],
      inserted_at: "2026-12-16T00:00:00Z",
    });
    const [run] = await client.runs.list({ outcome: "good" });
    expect(api.requests.at(-1)?.query).toContain("outcome=good");
    expect(run?.caller).toEqual({ kind: "api", id: "pls-web" });
    expect(run?.outcomes[0]).toMatchObject({ label: "good", score: 1, text: null });
    expect(run?.supersededByRunId).toBeNull();
  });

  it("records an outcome", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/runs/5/outcomes", [
      { status: 201, body: { data: { sequence: 3, label: "performed", score: 4.5 } } },
    ]);
    const outcome = await client.runs.recordOutcome(5, "performed", { score: 4.5, key: "p-1" });
    expect(outcome.label).toBe("performed");
    expect(api.requests.at(-1)?.body).toEqual({ label: "performed", score: 4.5, key: "p-1" });
  });

  it("pauses, resumes, reads spend and sets caps on an Agent", async () => {
    const { client, api } = makeClient();
    const agent = {
      id: 3,
      name: "pls",
      slug: "pls",
      paused: true,
      spend_caps: { hourly_usd: null, daily_usd: "20" },
    };
    api.scripted.set("POST /api/v2/agents/pls/pause", [{ status: 200, body: { data: agent } }]);
    api.scripted.set("POST /api/v2/agents/pls/resume", [
      { status: 200, body: { data: { ...agent, paused: false } } },
    ]);
    api.scripted.set("GET /api/v2/agents/pls/spend", [
      {
        status: 200,
        body: {
          data: {
            hourly: { spent_usd: "0.12", cap_usd: null, resets_at: "x", unpriced: [] },
            daily: { spent_usd: "1.5", cap_usd: "20", resets_at: "y", unpriced: [] },
            paused: false,
          },
        },
      },
    ]);
    api.scripted.set("PATCH /api/v2/agents/pls", [{ status: 200, body: { data: agent } }]);

    expect((await client.pause("pls")).paused).toBe(true);
    expect((await client.resume("pls")).paused).toBe(false);
    const spend = await client.spend("pls");
    expect(spend.daily).toMatchObject({ spentUsd: "1.5", capUsd: "20" });
    const capped = await client.setSpendCaps("pls", { dailyUsd: 20, hourlyUsd: null });
    expect(capped.spendCaps.dailyUsd).toBe("20");
    expect(api.requests.at(-1)?.body).toEqual({
      spend_caps: { hourly_usd: null, daily_usd: "20" },
    });
  });

  const grantRow = {
    id: 4,
    from: { id: 8, slug: "other", name: "other" },
    to: { id: 3, slug: "pls", name: "pls" },
    door: "support",
    created_by: "web",
    expires_at: null,
    inserted_at: "x",
  };

  const goalRow = {
    id: 12,
    agent_id: 3,
    subagent_id: 9,
    title: "Reach 1,000",
    target: "1,000 followers",
    done_when: [],
    status: "active",
    note_version: 1,
    fresh_runs: true,
    metric: { name: "followers", target: 1000, direction: "up", value: 40 },
    milestones: [{ id: 5, title: "First 100", status: "pending", needs_approval: true }],
    inserted_at: "x",
    updated_at: "y",
  };

  it("grants, lists and revokes who may ask an Agent", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/agents/pls/grants", [{ status: 201, body: { data: grantRow } }]);
    const grant = await client.grant("pls", "other", "support", {
      expiresAt: "2027-01-01T00:00:00Z",
    });
    expect(grant).toMatchObject({ id: 4, door: "support", from: { slug: "other" } });
    expect(api.requests.at(-1)?.body).toEqual({
      from: "other",
      door: "support",
      expires_at: "2027-01-01T00:00:00Z",
    });

    api.scripted.set("GET /api/v2/agents/pls/grants", [
      {
        status: 200,
        body: { data: { doors: [{ name: "support" }], incoming: [grantRow], outgoing: [] } },
      },
    ]);
    const grants = await client.listGrants("pls");
    expect(grants.incoming[0]?.createdBy).toBe("web");
    expect(grants.outgoing).toEqual([]);
    expect(grants.doors).toHaveLength(1);

    api.scripted.set("DELETE /api/v2/agents/pls/grants/4", [{ status: 204, body: undefined }]);
    await expect(client.revokeGrant("pls", 4)).resolves.toBeUndefined();
    expect(api.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/api/v2/agents/pls/grants/4",
    });
  });

  it("creates a goal with a snake_cased body", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/agents/pls/goals", [{ status: 201, body: { data: goalRow } }]);
    const goal = await client.createGoal("pls", {
      subagent: "growth-daily",
      title: "Reach 1,000",
      target: "1,000 followers",
      metric: { name: "followers", target: 1000 },
      budgetUsd: 150,
      freshRuns: true,
      milestones: [{ title: "First 100", check: "followers >= 100", needsApproval: true }],
    });
    expect(api.requests.at(-1)?.body).toEqual({
      subagent: "growth-daily",
      title: "Reach 1,000",
      target: "1,000 followers",
      metric: { name: "followers", target: 1000 },
      budget_usd: 150,
      fresh_runs: true,
      milestones: [{ title: "First 100", check: "followers >= 100", needs_approval: true }],
    });
    expect(goal).toMatchObject({ id: 12, agentId: 3, status: "active", freshRuns: true });
    expect(goal.metric).toMatchObject({ name: "followers", value: 40 });
    expect(goal.milestones[0]).toMatchObject({ id: 5, needsApproval: true });
  });

  it("lists goals, filtered by status", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/agents/pls/goals", [{ status: 200, body: { data: [goalRow] } }]);
    const goals = await client.listGoals("pls", { status: "active,paused" });
    expect(goals.map((g) => g.id)).toEqual([12]);
    expect(api.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v2/agents/pls/goals",
      query: "?status=active%2Cpaused",
    });
  });

  it("reads one goal in full", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/agents/pls/goals/12", [
      {
        status: 200,
        body: {
          data: {
            ...goalRow,
            spent_usd: "1.2500",
            runs: 3,
            recent_changes: [{ kind: "note", at: "z", data: { text: "hi" }, run_id: 7 }],
          },
        },
      },
    ]);
    const goal = await client.getGoal("pls", 12);
    expect(goal).toMatchObject({ spentUsd: "1.2500", runs: 3 });
    expect(goal.recentChanges[0]).toMatchObject({ kind: "note", runId: 7 });
  });

  it("updates a goal with a PATCH", async () => {
    const { client, api } = makeClient();
    api.scripted.set("PATCH /api/v2/agents/pls/goals/12", [
      { status: 200, body: { data: { ...goalRow, status: "paused" } } },
    ]);
    const goal = await client.updateGoal("pls", 12, {
      status: "paused",
      dropMilestones: [5],
      addMilestones: [{ title: "Next", dueAt: "2027-01-01T00:00:00Z" }],
      checker: "",
    });
    expect(goal.status).toBe("paused");
    expect(api.requests.at(-1)).toMatchObject({
      method: "PATCH",
      path: "/api/v2/agents/pls/goals/12",
      body: {
        status: "paused",
        drop_milestones: [5],
        add_milestones: [{ title: "Next", due_at: "2027-01-01T00:00:00Z" }],
        checker: "",
      },
    });
  });

  it("reads a goal's entries with filters", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/agents/pls/goals/12/entries", [
      {
        status: 200,
        body: { data: [{ kind: "metric", at: "z", data: { value: 40 }, by: "agent" }] },
      },
    ]);
    const entries = await client.goalEntries("pls", 12, { kind: "metric", limit: 5, beforeId: 9 });
    expect(entries).toEqual([
      { kind: "metric", at: "z", data: { value: 40 }, runId: null, by: "agent" },
    ]);
    expect(api.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v2/agents/pls/goals/12/entries",
      query: "?kind=metric&limit=5&before_id=9",
    });
  });

  it("decides a milestone", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/agents/pls/goals/12/milestones/5/decide", [
      { status: 200, body: { data: goalRow } },
    ]);
    const goal = await client.decideMilestone("pls", 12, 5, false, { note: "not yet" });
    expect(goal.id).toBe(12);
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/agents/pls/goals/12/milestones/5/decide",
      body: { approve: false, note: "not yet" },
    });
  });

  it("pushes an Agent's whole definition with channels", async () => {
    const { client, api } = makeClient();
    api.scripted.set("PUT /api/v2/agents/pls", [
      {
        status: 200,
        body: {
          data: {
            agent: { id: 3, name: "pls", slug: "pls" },
            version: 4,
            changed: true,
            diff: {},
            summary: "added manager",
            kept: [],
            subagents: [{ id: 9, name: "manager", inserted_at: "x" }],
          },
        },
      },
    ]);
    const manager = defineAgent({ name: "manager", role: "entry_point", inputPolicy: "steer" });
    const result = await client.define("pls", [manager], {
      channels: [
        { name: "slack", connection: "acme-slack", subagent: "manager", match: { dm: true } },
      ],
    });
    expect(result.version).toBe(4);
    expect(result.subagents[0]?.name).toBe("manager");
    const body = api.requests.at(-1)?.body as Record<string, unknown>;
    expect(body.channels).toEqual([
      { name: "slack", connection: "acme-slack", subagent: "manager", match: { dm: true } },
    ]);
    expect((body.subagents as Record<string, unknown>[])[0]).toMatchObject({
      name: "manager",
      role: "entry_point",
      model_config: { input_policy: "steer" },
    });
  });
});

describe("agents: delete, restore, status, runs", () => {
  it("delete sends no query by default and accepts a 204", async () => {
    const { client, api } = makeClient();
    api.scripted.set("DELETE /api/v2/subagents/7", [{ status: 204, body: undefined }]);
    await expect(client.agents.delete(7)).resolves.toBeUndefined();
    expect(api.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/api/v2/subagents/7",
      query: "",
    });
  });

  it("delete sends force=true, resolving a name", async () => {
    const { client, api } = makeClient();
    api.scripted.set("DELETE /api/v2/subagents/7", [{ status: 204, body: undefined }]);
    await client.agents.delete("support-bot", { force: true });
    expect(api.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/api/v2/subagents/7",
      query: "?force=true",
    });
  });

  it("delete omits force when false and raises NornsApiError on 409", async () => {
    const { client, api } = makeClient();
    api.scripted.set("DELETE /api/v2/subagents/7", [
      { status: 409, body: { error: "subagent has an active run" } },
    ]);
    await expect(client.agents.delete(7, { force: false })).rejects.toMatchObject({
      constructor: NornsApiError,
      status: 409,
    });
    expect(api.requests.at(-1)?.query).toBe("");
  });

  it("restore posts and parses the subagent; 409 raises", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/subagents/7/restore", [
      { status: 200, body: { data: bot } },
      { status: 409, body: { error: "a live subagent now has this name" } },
    ]);
    const restored = await client.agents.restore(7);
    expect(restored).toMatchObject({ id: 7, name: "support-bot" });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/subagents/7/restore",
    });
    await expect(client.agents.restore(7)).rejects.toBeInstanceOf(NornsApiError);
  });

  it("status reports a stopped subagent", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/subagents/7/status", [
      { status: 200, body: { data: { status: "stopped", subagent_id: 7 } } },
    ]);
    expect(await client.agents.status("support-bot")).toEqual({
      status: "stopped",
      agentId: 7,
      conversationId: undefined,
      conversationKey: undefined,
      runId: undefined,
      step: undefined,
      messageCount: undefined,
    });
  });

  it("status parses a running process state", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/subagents/7/status", [
      {
        status: 200,
        body: {
          data: {
            subagent_id: 7,
            conversation_id: 3,
            conversation_key: "slack:U1",
            run_id: 42,
            status: "awaiting_llm",
            step: 2,
            message_count: 5,
          },
        },
      },
    ]);
    expect(await client.agents.status(7)).toEqual({
      status: "awaiting_llm",
      agentId: 7,
      conversationId: 3,
      conversationKey: "slack:U1",
      runId: 42,
      step: 2,
      messageCount: 5,
    });
    expect(api.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v2/subagents/7/status",
    });
  });

  it("runs parses each run and sends no query", async () => {
    const { client, api } = makeClient();
    const raw = (id: number) => ({
      id,
      subagent_id: 7,
      status: "completed",
      trigger_type: "message",
      output: `out${id}`,
      inserted_at: "a",
      updated_at: "b",
    });
    api.scripted.set("GET /api/v2/subagents/7/runs", [
      { status: 200, body: { data: [raw(1), raw(2)] } },
    ]);
    const runs = await client.agents.runs(7);
    expect(runs.map((r) => r.id)).toEqual([1, 2]);
    expect(runs[0]).toMatchObject({ agentId: 7, status: "completed", output: "out1" });
    expect(api.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v2/subagents/7/runs",
      query: "",
    });
  });
});

describe("NornsClient agent records", () => {
  const record = {
    id: 3,
    name: "pls",
    slug: "pls",
    archived_at: null,
    paused: false,
    spend_caps: { hourly_usd: null, daily_usd: null },
    workers: "shared",
    model_keys: { anthropic: "main" },
    definition_owner: "code",
    inserted_at: "2026-10-15T00:00:00Z",
  };

  it("lists Agents, and the archived ones on request", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/agents", [
      { status: 200, body: { data: [record] } },
      { status: 200, body: { data: [{ ...record, archived_at: "2026-11-01T00:00:00Z" }] } },
    ]);
    const live = await client.listAgentRecords();
    expect(live[0]).toMatchObject({ slug: "pls", workers: "shared", definitionOwner: "code" });
    expect(live[0]?.modelKeys).toEqual({ anthropic: "main" });
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/agents", query: "" });
    const archived = await client.listAgentRecords({ archived: true });
    expect(archived[0]?.archivedAt).toBe("2026-11-01T00:00:00Z");
    expect(api.requests.at(-1)?.query).toBe("?archived=true");
  });

  it("creates an Agent, sending only the fields given", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/agents", [
      { status: 201, body: { data: record } },
      { status: 201, body: { data: record } },
    ]);
    const created = await client.createAgent({
      name: "pls",
      slug: "pls",
      workers: "shared",
      definitionOwner: "code",
    });
    expect(created.id).toBe(3);
    expect(api.requests.at(-1)).toMatchObject({ method: "POST", path: "/api/v2/agents" });
    expect(api.requests.at(-1)?.body).toEqual({
      name: "pls",
      slug: "pls",
      workers: "shared",
      definition_owner: "code",
    });
    await client.createAgent({ slug: "pls" });
    expect(api.requests.at(-1)?.body).toEqual({ slug: "pls" });
  });

  it("gets an Agent with its subagents", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/agents/my%20agent", [
      { status: 200, body: { data: { ...record, subagents: [bot] } } },
    ]);
    const agent = await client.getAgentRecord("my agent");
    expect(agent.subagents[0]?.name).toBe("support-bot");
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/agents/my%20agent" });
  });

  it("deletes an Agent: 204 with no body, force as a query", async () => {
    const { client, api } = makeClient();
    api.scripted.set("DELETE /api/v2/agents/pls", [
      { status: 204, body: undefined },
      { status: 204, body: undefined },
    ]);
    await expect(client.deleteAgent("pls")).resolves.toBeUndefined();
    expect(api.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/api/v2/agents/pls",
      query: "",
      body: undefined,
    });
    await client.deleteAgent("pls", { force: true });
    expect(api.requests.at(-1)?.query).toBe("?force=true");
  });

  it("surfaces a creator key's 403 on delete and restore", async () => {
    const { client, api } = makeClient();
    const forbidden = { status: 403, body: { error: "forbidden" } };
    api.scripted.set("DELETE /api/v2/agents/pls", [forbidden]);
    api.scripted.set("POST /api/v2/agents/pls/restore", [forbidden]);
    await expect(client.deleteAgent("pls")).rejects.toMatchObject({ status: 403 });
    await expect(client.restoreAgent("pls")).rejects.toBeInstanceOf(NornsApiError);
  });

  it("restores an Agent, with what came back and what was skipped", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/agents/pls/restore", [
      { status: 200, body: { data: { ...record, restored: ["manager"], skipped: ["old"] } } },
    ]);
    const restored = await client.restoreAgent("pls");
    expect(restored).toMatchObject({ slug: "pls", restored: ["manager"], skipped: ["old"] });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/agents/pls/restore",
      body: undefined,
    });
  });

  it("reads the latest definition, and 404s when there is none", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/agents/pls/definition", [
      {
        status: 200,
        body: {
          data: {
            number: 2,
            diff: { added: ["manager"] },
            summary: "added manager",
            inserted_at: "2026-10-16T00:00:00Z",
            definition: { subagents: [] },
          },
        },
      },
      { status: 404, body: { error: "this agent has no definition yet" } },
    ]);
    const def = await client.getAgentDefinition("pls");
    expect(def).toMatchObject({
      number: 2,
      summary: "added manager",
      definition: { subagents: [] },
    });
    expect(api.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v2/agents/pls/definition",
    });
    await expect(client.getAgentDefinition("pls")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("lists definition versions without the definition", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/agents/3/versions", [
      {
        status: 200,
        body: {
          data: [{ number: 1, diff: {}, summary: null, inserted_at: "2026-10-15T00:00:00Z" }],
        },
      },
    ]);
    const versions = await client.listAgentVersions(3);
    expect(versions).toEqual([
      { number: 1, diff: {}, summary: null, insertedAt: "2026-10-15T00:00:00Z" },
    ]);
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/agents/3/versions" });
  });
});

describe("connectors and connections", () => {
  const conn = {
    id: 4,
    name: "support",
    connector: "slack",
    agent_id: null,
    config: {},
    secrets_set: ["bot_token"],
    enabled: true,
    hosted: false,
    status: "connected",
    status_detail: null,
    status_at: null,
    identity: null,
    gateway: null,
    inserted_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };

  it("lists connectors", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/connectors", [
      {
        status: 200,
        body: {
          data: [
            {
              name: "slack",
              title: "Slack",
              summary: "s",
              needs: "n",
              secrets: [],
              config: [],
              served: true,
              hosted: false,
              first_party: true,
            },
          ],
        },
      },
    ]);
    const list = await client.listConnectors();
    expect(list[0]).toMatchObject({ name: "slack", served: true, firstParty: true });
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/connectors" });
  });

  it("creates a connection sending only given fields", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/connections", [{ status: 201, body: { data: conn } }]);
    const c = await client.createConnection({
      name: "support",
      connector: "slack",
      secrets: { bot_token: "x" },
      enabled: false,
      agent: "pls",
    });
    expect(c).toMatchObject({ id: 4, secretsSet: ["bot_token"], agentId: null });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/connections",
      body: {
        name: "support",
        connector: "slack",
        secrets: { bot_token: "x" },
        enabled: false,
        agent: "pls",
      },
    });
    api.scripted.set("POST /api/v2/connections", [{ status: 201, body: { data: conn } }]);
    await client.createConnection({ name: "a", connector: "slack" });
    expect(api.requests.at(-1)?.body).toEqual({ name: "a", connector: "slack" });
  });

  it("lists and gets connections", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/connections", [{ status: 200, body: { data: [conn] } }]);
    expect(await client.listConnections()).toHaveLength(1);
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/connections" });

    api.scripted.set("GET /api/v2/connections/4", [
      {
        status: 200,
        body: {
          data: {
            ...conn,
            bindings: [
              {
                agent: "pls",
                agent_id: 1,
                channel: "c",
                subagent: "mgr",
                match: { dm: true },
                route_id: 9,
              },
            ],
          },
        },
      },
    ]);
    const d = await client.getConnection(4);
    expect(d.bindings[0]).toMatchObject({ agent: "pls", routeId: 9, match: { dm: true } });
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/connections/4" });
  });

  it("sends agent on update only when the key is present", async () => {
    const { client, api } = makeClient();
    for (const key of ["PATCH /api/v2/connections/4"]) {
      api.scripted.set(key, [
        { status: 200, body: { data: conn } },
        { status: 200, body: { data: conn } },
        { status: 200, body: { data: conn } },
        { status: 200, body: { data: conn } },
      ]);
    }
    await client.updateConnection(4, { enabled: false });
    expect(api.requests.at(-1)).toMatchObject({ method: "PATCH", path: "/api/v2/connections/4" });
    expect(api.requests.at(-1)?.body).toEqual({ enabled: false });

    await client.updateConnection(4, { agent: null });
    expect(api.requests.at(-1)?.body).toEqual({ agent: null });

    await client.updateConnection(4, { agent: "" });
    expect(api.requests.at(-1)?.body).toEqual({ agent: "" });

    await client.updateConnection(4, { name: "n", agent: "pls" });
    expect(api.requests.at(-1)?.body).toEqual({ name: "n", agent: "pls" });
  });

  it("deletes a connection", async () => {
    const { client, api } = makeClient();
    api.scripted.set("DELETE /api/v2/connections/a%2Fb", [{ status: 204, body: undefined }]);
    await client.deleteConnection("a/b");
    expect(api.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/api/v2/connections/a%2Fb",
    });
  });

  it("lists messages with limit as a query param", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/connections/4/messages", [
      {
        status: 200,
        body: {
          data: [
            {
              id: 1,
              direction: "in",
              status: "ok",
              text: "hi",
              conversation_key: "k",
              run_id: 7,
              inserted_at: "2026-12-01T00:00:00Z",
            },
          ],
        },
      },
      { status: 200, body: { data: [] } },
    ]);
    const msgs = await client.listConnectionMessages(4, { limit: 5 });
    expect(msgs[0]).toMatchObject({ id: 1, text: "hi", conversationKey: "k", runId: 7 });
    expect(api.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v2/connections/4/messages",
      query: "?limit=5",
    });
    await client.listConnectionMessages(4);
    expect(api.requests.at(-1)?.query).toBe("");
  });

  it("creates and deletes routes", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/connections/4/routes", [
      {
        status: 201,
        body: {
          data: {
            id: 9,
            agent: "pls",
            agent_id: 1,
            subagent: "mgr",
            match: { dm: true },
            conversation: "chat",
            inserted_at: "2026-12-01T00:00:00Z",
          },
        },
      },
      { status: 422, body: { error: { subagent: ["is not a live subagent of the Agent"] } } },
    ]);
    const route = await client.createConnectionRoute(4, {
      subagent: "mgr",
      agent: "pls",
      match: { dm: true, mention: false, chats: ["c1"], senders: ["u1"] },
      conversation: "chat",
    });
    expect(route).toMatchObject({ id: 9, agentId: 1, conversation: "chat" });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/connections/4/routes",
      body: {
        subagent: "mgr",
        agent: "pls",
        match: { dm: true, mention: false, chats: ["c1"], senders: ["u1"] },
        conversation: "chat",
      },
    });
    await expect(client.createConnectionRoute(4, { subagent: "nope" })).rejects.toMatchObject({
      status: 422,
    });
    expect(api.requests.at(-1)?.body).toEqual({ subagent: "nope" });

    api.scripted.set("DELETE /api/v2/connections/4/routes/9", [{ status: 204, body: undefined }]);
    await client.deleteConnectionRoute(4, 9);
    expect(api.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/api/v2/connections/4/routes/9",
    });
  });
});

describe("OAuth providers, grants and credentials", () => {
  const provider = {
    id: 3,
    name: "github",
    preset: "github",
    agent_id: null,
    authorize_url: "https://a",
    token_url: "https://t",
    userinfo_url: null,
    client_id: "cid",
    client_secret_set: true,
    scopes: ["repo"],
    auth_params: { x: "y" },
    redirect_uri: "https://r",
    inserted_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };
  const credential = {
    id: 5,
    name: "gh",
    kind: "secret",
    agent_id: 1,
    hosts: ["api.github.com"],
    oauth_provider: null,
    secret_set: true,
    last_used_at: null,
    inserted_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };

  it("creates an OAuth provider with every option", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/oauth/providers", [{ status: 201, body: { data: provider } }]);
    const p = await client.createOAuthProvider({
      name: "github",
      preset: "github",
      authorizeUrl: "https://a",
      tokenUrl: "https://t",
      userinfoUrl: "https://u",
      clientId: "cid",
      clientSecret: "s3",
      scopes: ["repo"],
      authParams: { x: "y" },
      agent: "pls",
    });
    expect(p).toMatchObject({
      id: 3,
      clientSecretSet: true,
      authParams: { x: "y" },
      redirectUri: "https://r",
      userinfoUrl: null,
    });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/oauth/providers",
      body: {
        name: "github",
        preset: "github",
        authorize_url: "https://a",
        token_url: "https://t",
        userinfo_url: "https://u",
        client_id: "cid",
        client_secret: "s3",
        scopes: ["repo"],
        auth_params: { x: "y" },
        agent: "pls",
      },
    });
  });

  it("sends only the OAuth provider options given", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/oauth/providers", [{ status: 201, body: { data: provider } }]);
    await client.createOAuthProvider({ preset: "github", clientId: "cid" });
    expect(api.requests.at(-1)?.body).toEqual({ preset: "github", client_id: "cid" });
  });

  it("lists, gets and deletes OAuth providers", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/oauth/providers", [{ status: 200, body: { data: [provider] } }]);
    api.scripted.set("GET /api/v2/oauth/providers/3", [{ status: 200, body: { data: provider } }]);
    api.scripted.set("DELETE /api/v2/oauth/providers/3", [{ status: 204, body: undefined }]);
    expect(await client.listOAuthProviders()).toHaveLength(1);
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/oauth/providers" });
    expect(await client.getOAuthProvider("3")).toMatchObject({ name: "github" });
    expect(api.requests.at(-1)?.path).toBe("/api/v2/oauth/providers/3");
    await client.deleteOAuthProvider(3);
    expect(api.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/api/v2/oauth/providers/3",
    });
  });

  it("updates an OAuth provider, keeping userinfoUrl null distinct from omitted", async () => {
    const { client, api } = makeClient();
    api.scripted.set("PATCH /api/v2/oauth/providers/3", [
      { status: 200, body: { data: provider } },
      { status: 200, body: { data: provider } },
      { status: 200, body: { data: provider } },
    ]);
    await client.updateOAuthProvider(3, { clientId: "new", clientSecret: "s4", scopes: [] });
    expect(api.requests.at(-1)).toMatchObject({
      method: "PATCH",
      path: "/api/v2/oauth/providers/3",
      body: { client_id: "new", client_secret: "s4", scopes: [] },
    });
    expect(api.requests.at(-1)?.body).not.toHaveProperty("userinfo_url");
    await client.updateOAuthProvider(3, { userinfoUrl: null });
    expect(api.requests.at(-1)?.body).toEqual({ userinfo_url: null });
    await client.updateOAuthProvider(3, { userinfoUrl: "https://u", name: "n", authParams: {} });
    expect(api.requests.at(-1)?.body).toEqual({
      userinfo_url: "https://u",
      name: "n",
      auth_params: {},
    });
  });

  it("lists and revokes OAuth grants", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/oauth/grants", [
      {
        status: 200,
        body: {
          data: [
            {
              id: 8,
              provider: "github",
              agent: "pls",
              agent_id: 1,
              person_id: "p1",
              person_name: "Pat",
              identity: { login: "pat" },
              scopes: ["repo"],
              status: "active",
              status_detail: null,
              expires_at: null,
              last_used_at: null,
              inserted_at: "2026-12-01T00:00:00Z",
              updated_at: "2026-12-01T00:00:00Z",
            },
          ],
        },
      },
    ]);
    api.scripted.set("DELETE /api/v2/oauth/grants/8", [{ status: 204, body: undefined }]);
    const grants = await client.listOAuthGrants();
    expect(grants[0]).toMatchObject({
      id: 8,
      provider: "github",
      agentId: 1,
      personName: "Pat",
      status: "active",
    });
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/oauth/grants" });
    await client.deleteOAuthGrant(8);
    expect(api.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/api/v2/oauth/grants/8",
    });
  });

  it("creates a credential, sending only what is given", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/credentials", [
      { status: 201, body: { data: credential } },
      { status: 201, body: { data: credential } },
    ]);
    const c = await client.createCredential({
      name: "gh",
      hosts: ["api.github.com"],
      oauthProvider: "github",
      kind: "github_app",
      appId: "42",
      secret: "pem",
      agent: 1,
    });
    expect(c).toMatchObject({ id: 5, secretSet: true, hosts: ["api.github.com"], agentId: 1 });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/credentials",
      body: {
        name: "gh",
        hosts: ["api.github.com"],
        oauth_provider: "github",
        kind: "github_app",
        app_id: "42",
        secret: "pem",
        agent: 1,
      },
    });
    await client.createCredential({ name: "gh", secret: "x" });
    expect(api.requests.at(-1)?.body).toEqual({ name: "gh", secret: "x" });
  });

  it("lists, gets, updates and deletes credentials", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/credentials", [{ status: 200, body: { data: [credential] } }]);
    api.scripted.set("GET /api/v2/credentials/5", [{ status: 200, body: { data: credential } }]);
    api.scripted.set("PATCH /api/v2/credentials/5", [
      { status: 200, body: { data: credential } },
      { status: 200, body: { data: credential } },
    ]);
    api.scripted.set("DELETE /api/v2/credentials/5", [{ status: 204, body: undefined }]);
    expect(await client.listCredentials()).toHaveLength(1);
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/credentials" });
    expect(await client.getCredential(5)).toMatchObject({ name: "gh", kind: "secret" });
    expect(api.requests.at(-1)?.path).toBe("/api/v2/credentials/5");
    await client.updateCredential(5, { secret: "rot" });
    expect(api.requests.at(-1)).toMatchObject({
      method: "PATCH",
      path: "/api/v2/credentials/5",
      body: { secret: "rot" },
    });
    await client.updateCredential(5, { hosts: ["a.com"], appId: "7" });
    expect(api.requests.at(-1)?.body).toEqual({ hosts: ["a.com"], app_id: "7" });
    await client.deleteCredential(5);
    expect(api.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/api/v2/credentials/5",
    });
  });
});

describe("triggers, events and hooks", () => {
  const trigger = {
    id: 4,
    subagent_id: 3,
    name: "digest",
    kind: "schedule",
    cron: "@daily",
    timezone: "Etc/UTC",
    event: null,
    event_filter: null,
    message: "Summarise",
    conversation_key: null,
    enabled: true,
    last_fired_at: null,
    fire_at: null,
    self_scheduled: false,
    post_to: { connection: 2, chat: "general" },
    created_by_run_id: null,
    inserted_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
  };
  const hook = {
    id: 6,
    subagent_id: 3,
    name: "github",
    token: "tok123",
    path: "/api/v2/hooks/tok123",
    message_path: "$.text",
    conversation_key_path: null,
    signature_type: "github",
    enabled: true,
    inserted_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
  };

  it("creates a trigger, sending only what is given", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/triggers", [
      { status: 201, body: { data: trigger } },
      { status: 201, body: { data: trigger } },
    ]);
    const t = await client.createTrigger({
      subagentId: 3,
      name: "digest",
      message: "Summarise",
      kind: "schedule",
      cron: "@daily",
      timezone: "Europe/Paris",
      event: "e",
      eventFilter: { env: "prod" },
      conversationKey: "k",
      enabled: false,
      fireAt: "2026-12-01T00:00:00Z",
      postTo: { connection: 2, chat: "general" },
    });
    expect(t).toMatchObject({
      id: 4,
      subagentId: 3,
      conversationKey: null,
      postTo: { connection: 2, chat: "general" },
    });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/triggers",
      body: {
        subagent_id: 3,
        name: "digest",
        message: "Summarise",
        kind: "schedule",
        cron: "@daily",
        timezone: "Europe/Paris",
        event: "e",
        event_filter: { env: "prod" },
        conversation_key: "k",
        enabled: false,
        fire_at: "2026-12-01T00:00:00Z",
        post_to: { connection: 2, chat: "general" },
      },
    });
    await client.createTrigger({ subagentId: "3", name: "n", message: "m" });
    expect(api.requests.at(-1)?.body).toEqual({ subagent_id: "3", name: "n", message: "m" });
  });

  it("lists, gets and deletes triggers", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/triggers", [
      { status: 200, body: { data: [trigger] } },
      { status: 200, body: { data: [trigger] } },
    ]);
    api.scripted.set("GET /api/v2/triggers/4", [{ status: 200, body: { data: trigger } }]);
    api.scripted.set("DELETE /api/v2/triggers/4", [{ status: 204, body: undefined }]);
    expect(await client.listTriggers()).toHaveLength(1);
    expect(api.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v2/triggers",
      query: "",
    });
    await client.listTriggers({ subagentId: 3 });
    expect(api.requests.at(-1)?.query).toBe("?subagent_id=3");
    expect(await client.getTrigger(4)).toMatchObject({ name: "digest", cron: "@daily" });
    expect(api.requests.at(-1)?.path).toBe("/api/v2/triggers/4");
    await client.deleteTrigger("4");
    expect(api.requests.at(-1)).toMatchObject({ method: "DELETE", path: "/api/v2/triggers/4" });
  });

  it("updates a trigger: omitted keys are not sent, null is", async () => {
    const { client, api } = makeClient();
    api.scripted.set("PATCH /api/v2/triggers/4", [
      { status: 200, body: { data: trigger } },
      { status: 200, body: { data: trigger } },
    ]);
    await client.updateTrigger(4, { enabled: false });
    expect(api.requests.at(-1)).toMatchObject({
      method: "PATCH",
      path: "/api/v2/triggers/4",
      body: { enabled: false },
    });
    expect(api.requests.at(-1)?.body).toEqual({ enabled: false });
    await client.updateTrigger(4, {
      cron: null,
      event: null,
      conversationKey: null,
      fireAt: null,
      postTo: null,
      name: "x",
    });
    expect(api.requests.at(-1)?.body).toEqual({
      name: "x",
      cron: null,
      event: null,
      conversation_key: null,
      fire_at: null,
      post_to: null,
    });
  });

  it("fires a trigger and returns the unwrapped body; a busy agent is a 409", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/triggers/4/fire", [
      { status: 202, body: { status: "accepted", run_id: 42 } },
      { status: 409, body: { error: "agent is busy" } },
    ]);
    expect(await client.fireTrigger(4)).toMatchObject({ status: "accepted", runId: 42 });
    expect(api.requests.at(-1)).toMatchObject({ method: "POST", path: "/api/v2/triggers/4/fire" });
    const err = await client.fireTrigger(4).catch((e) => e);
    expect(err).toBeInstanceOf(NornsApiError);
    expect(err.status).toBe(409);
  });

  it("sends an event and returns the unwrapped body", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/events", [
      {
        status: 202,
        body: {
          status: "accepted",
          event: "deploy.done",
          fired: [{ id: 4, run_id: 9 }],
          skipped: [],
        },
      },
      { status: 202, body: { status: "accepted", event: "x", fired: [], skipped: [] } },
    ]);
    const r = await client.sendEvent("deploy.done", { env: "prod" });
    expect(r).toMatchObject({ status: "accepted", event: "deploy.done", skipped: [] });
    expect(r.fired).toHaveLength(1);
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/events",
      body: { event: "deploy.done", payload: { env: "prod" } },
    });
    await client.sendEvent("x");
    expect(api.requests.at(-1)?.body).toEqual({ event: "x" });
  });

  it("creates a hook, sending only what is given", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/hooks", [
      { status: 201, body: { data: hook } },
      { status: 201, body: { data: hook } },
    ]);
    const h = await client.createHook({
      subagentId: 3,
      name: "github",
      messagePath: "$.text",
      conversationKeyPath: "$.id",
      signatureType: "github",
      signingSecret: "s",
      enabled: true,
    });
    expect(h).toMatchObject({ id: 6, token: "tok123", path: "/api/v2/hooks/tok123" });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/hooks",
      body: {
        subagent_id: 3,
        name: "github",
        message_path: "$.text",
        conversation_key_path: "$.id",
        signature_type: "github",
        signing_secret: "s",
        enabled: true,
      },
    });
    await client.createHook({ subagentId: 3, name: "n" });
    expect(api.requests.at(-1)?.body).toEqual({ subagent_id: 3, name: "n" });
  });

  it("lists, gets and deletes hooks", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/hooks", [{ status: 200, body: { data: [hook] } }]);
    api.scripted.set("GET /api/v2/hooks/6", [{ status: 200, body: { data: hook } }]);
    api.scripted.set("DELETE /api/v2/hooks/6", [{ status: 204, body: undefined }]);
    expect(await client.listHooks()).toHaveLength(1);
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/hooks" });
    expect(await client.getHook(6)).toMatchObject({
      signatureType: "github",
      messagePath: "$.text",
    });
    expect(api.requests.at(-1)?.path).toBe("/api/v2/hooks/6");
    await client.deleteHook(6);
    expect(api.requests.at(-1)).toMatchObject({ method: "DELETE", path: "/api/v2/hooks/6" });
  });

  it("updates a hook: omitted keys are not sent, null is", async () => {
    const { client, api } = makeClient();
    api.scripted.set("PATCH /api/v2/hooks/6", [
      { status: 200, body: { data: hook } },
      { status: 200, body: { data: hook } },
    ]);
    await client.updateHook(6, { enabled: false });
    expect(api.requests.at(-1)).toMatchObject({ method: "PATCH", path: "/api/v2/hooks/6" });
    expect(api.requests.at(-1)?.body).toEqual({ enabled: false });
    await client.updateHook(6, {
      messagePath: null,
      conversationKeyPath: null,
      signingSecret: "r",
    });
    expect(api.requests.at(-1)?.body).toEqual({
      message_path: null,
      conversation_key_path: null,
      signing_secret: "r",
    });
  });
});

describe("sessions, keys and workers", () => {
  const session = {
    id: 12,
    key: "k1",
    subagent_id: 3,
    subagent_name: "bot",
    gard_id: null,
    message_count: 2,
    summary: null,
    title: "Billing",
    status: "stopped",
    run: null,
    first_message: "hi",
    archived_at: null,
    inserted_at: "2026-10-15T00:00:00Z",
    updated_at: "2026-10-15T00:00:00Z",
  };

  it("lists sessions, sending only the filters given", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/sessions", [
      { status: 200, body: { data: [session] } },
      { status: 200, body: { data: [] } },
    ]);
    const [s] = await client.listSessions();
    expect(s).toMatchObject({ id: 12, subagentName: "bot", title: "Billing", archivedAt: null });
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/sessions" });
    expect(api.requests.at(-1)?.query).toBe("");
    await client.listSessions({ limit: 5, archived: false, subagents: false });
    expect(api.requests.at(-1)?.query).toBe("?limit=5&archived=false&subagents=false");
  });

  it("gets a session with messages and runs", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/sessions/12", [
      {
        status: 200,
        body: {
          data: {
            ...session,
            messages: [{ role: "user", content: "hi" }],
            runs: [{ id: 1, status: "completed" }],
          },
        },
      },
    ]);
    const s = await client.getSession(12);
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/sessions/12" });
    expect(s.messages).toEqual([{ role: "user", content: "hi" }]);
    expect(s.runs).toEqual([{ id: 1, status: "completed" }]);
  });

  it("updates a session title, sending null to clear it", async () => {
    const { client, api } = makeClient();
    api.scripted.set("PATCH /api/v2/sessions/a%2Fb", [
      { status: 200, body: { data: session } },
      { status: 200, body: { data: { ...session, title: null } } },
    ]);
    await client.updateSession("a/b", { title: "Billing" });
    expect(api.requests.at(-1)).toMatchObject({
      method: "PATCH",
      path: "/api/v2/sessions/a%2Fb",
      body: { title: "Billing" },
    });
    const s = await client.updateSession("a/b", { title: null });
    expect(api.requests.at(-1)?.body).toEqual({ title: null });
    expect(s.title).toBeNull();
  });

  it("archives a session, with force only when given", async () => {
    const { client, api } = makeClient();
    api.scripted.set("DELETE /api/v2/sessions/12", [
      { status: 204, body: undefined },
      { status: 409, body: { error: "session has an active run" } },
      { status: 204, body: undefined },
    ]);
    await client.deleteSession(12);
    expect(api.requests.at(-1)).toMatchObject({ method: "DELETE", path: "/api/v2/sessions/12" });
    expect(api.requests.at(-1)?.query).toBe("");
    await expect(client.deleteSession(12)).rejects.toMatchObject({ status: 409 });
    await client.deleteSession(12, { force: true });
    expect(api.requests.at(-1)?.query).toBe("?force=true");
  });

  it("restores a session", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/sessions/12/restore", [
      { status: 200, body: { data: session } },
    ]);
    const s = await client.restoreSession(12);
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/sessions/12/restore",
    });
    expect(s.archivedAt).toBeNull();
  });

  it("creates a key with its one-time token", async () => {
    const { client, api } = makeClient();
    const data = {
      name: "ci",
      scope: { kind: "api", agents: "all" },
      inserted_at: "t",
      token: "nrn_x",
    };
    api.scripted.set("POST /api/v2/keys", [
      { status: 201, body: { data } },
      { status: 201, body: { data: { ...data, scope: { kind: "worker" } } } },
      { status: 422, body: { error: { name: ["has already been taken"] } } },
    ]);
    const k = await client.createKey({
      name: "ci",
      scope: { kind: "api", agents: ["bot"], actsForPeople: true },
    });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/keys",
      body: { name: "ci", scope: { kind: "api", agents: ["bot"], acts_for_people: true } },
    });
    expect(k).toEqual({
      name: "ci",
      scope: { kind: "api", agents: "all" },
      insertedAt: "t",
      token: "nrn_x",
    });
    await client.createKey({
      name: "w",
      scope: { kind: "worker", gardId: 3, capabilities: ["llm", "tools"] },
    });
    expect(api.requests.at(-1)?.body).toEqual({
      name: "w",
      scope: { kind: "worker", gard_id: 3, capabilities: ["llm", "tools"] },
    });
    await expect(
      client.createKey({ name: "ci", scope: { kind: "api", agents: "all" } }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("lists keys and deletes one by encoded name", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/keys", [
      { status: 200, body: { data: [{ name: "ci", scope: { kind: "api" }, inserted_at: "t" }] } },
    ]);
    api.scripted.set("DELETE /api/v2/keys/my%20key", [{ status: 204, body: undefined }]);
    expect(await client.listKeys()).toEqual([
      { name: "ci", scope: { kind: "api" }, insertedAt: "t" },
    ]);
    await client.deleteKey("my key");
    expect(api.requests.at(-1)).toMatchObject({ method: "DELETE", path: "/api/v2/keys/my%20key" });
  });

  it("lists connected workers", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/workers", [
      {
        status: 200,
        body: {
          data: [
            {
              worker_id: "w1",
              capabilities: ["llm", "tools"],
              tools: ["a"],
              tool_count: 1,
              packs: [{ pack: "p", tools: ["a"] }],
              gard: null,
              agents: "all",
              shared: false,
              draining: false,
              serverless: false,
              connected_at: "t",
            },
          ],
        },
      },
    ]);
    const [w] = await client.listWorkers();
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/workers" });
    expect(w).toMatchObject({ workerId: "w1", toolCount: 1, connectedAt: "t", serverless: false });
  });
});

describe("NornsClient serverless workers and stand-ins", () => {
  const wire = {
    id: 3,
    worker_id: "w1",
    wake_url: "https://w.example/wake",
    tools: [{ name: "t", description: "d", input_schema: { type: "object" }, pack: "p" }],
    capabilities: ["tools"],
    enabled: true,
    agents: "all",
    awake: false,
    last_woken_at: null,
    inserted_at: "t0",
    updated_at: "t1",
  };
  const parsed = {
    id: 3,
    workerId: "w1",
    wakeUrl: "https://w.example/wake",
    tools: [{ name: "t", description: "d", inputSchema: { type: "object" }, pack: "p" }],
    capabilities: ["tools"],
    enabled: true,
    agents: "all",
    awake: false,
    lastWokenAt: null,
    insertedAt: "t0",
    updatedAt: "t1",
  };

  it("creates a serverless worker, sending no secret", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/serverless_workers", [
      { status: 201, body: { data: { ...wire, secret: "s3" } } },
      { status: 422, body: { error: { worker_id: ["has already been taken"] } } },
    ]);
    const w = await client.createServerlessWorker({
      workerId: "w1",
      wakeUrl: "https://w.example/wake",
      tools: [{ name: "t", description: "d", inputSchema: { type: "object" }, pack: "p" }],
      capabilities: ["tools"],
      enabled: true,
      agents: ["triage"],
    });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/serverless_workers",
      body: {
        worker_id: "w1",
        wake_url: "https://w.example/wake",
        tools: [{ name: "t", description: "d", input_schema: { type: "object" }, pack: "p" }],
        capabilities: ["tools"],
        enabled: true,
        agents: ["triage"],
      },
    });
    expect(api.requests.at(-1)?.body).not.toHaveProperty("secret");
    expect(w).toEqual({ ...parsed, secret: "s3" });
    await expect(
      client.createServerlessWorker({ workerId: "w1", wakeUrl: "https://w.example/wake" }),
    ).rejects.toMatchObject({ status: 422 });
    expect(api.requests.at(-1)?.body).toEqual({
      worker_id: "w1",
      wake_url: "https://w.example/wake",
    });
  });

  it("lists and gets serverless workers without a secret", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/serverless_workers", [{ status: 200, body: { data: [wire] } }]);
    api.scripted.set("GET /api/v2/serverless_workers/3", [{ status: 200, body: { data: wire } }]);
    expect(await client.listServerlessWorkers()).toEqual([parsed]);
    expect(api.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v2/serverless_workers",
    });
    const w = await client.getServerlessWorker(3);
    expect(api.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v2/serverless_workers/3",
    });
    expect(w).toEqual(parsed);
    expect(w).not.toHaveProperty("secret");
  });

  it("updates a serverless worker, sending only the fields given", async () => {
    const { client, api } = makeClient();
    api.scripted.set("PATCH /api/v2/serverless_workers/3", [
      { status: 200, body: { data: { ...wire, enabled: false } } },
      { status: 200, body: { data: wire } },
    ]);
    const w = await client.updateServerlessWorker(3, { enabled: false });
    expect(api.requests.at(-1)).toMatchObject({
      method: "PATCH",
      path: "/api/v2/serverless_workers/3",
      body: { enabled: false },
    });
    expect(w.enabled).toBe(false);
    await client.updateServerlessWorker(3, {
      workerId: "w2",
      wakeUrl: "https://w.example/2",
      tools: [],
      capabilities: ["llm"],
      agents: "all",
    });
    expect(api.requests.at(-1)?.body).toEqual({
      worker_id: "w2",
      wake_url: "https://w.example/2",
      tools: [],
      capabilities: ["llm"],
      agents: "all",
    });
  });

  it("deletes a serverless worker", async () => {
    const { client, api } = makeClient();
    api.scripted.set("DELETE /api/v2/serverless_workers/3", [{ status: 204, body: undefined }]);
    expect(await client.deleteServerlessWorker(3)).toBeUndefined();
    expect(api.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/api/v2/serverless_workers/3",
    });
  });

  it("wakes a serverless worker (202: queued)", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/serverless_workers/3/wake", [
      { status: 202, body: { data: { worker_id: "w1", status: "waking" } } },
    ]);
    expect(await client.wakeServerlessWorker(3)).toEqual({ workerId: "w1", status: "waking" });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/serverless_workers/3/wake",
    });
  });

  it("asks for stand-ins", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/credentials/stand-ins", [
      {
        status: 200,
        body: {
          data: {
            person: "ann",
            stand_ins: { github: "nst_abc" },
            agent_id: 7,
            expires_in: 300,
          },
        },
      },
      {
        status: 200,
        body: { data: { person: "bo", stand_ins: {}, agent_id: 7, expires_in: 300 } },
      },
    ]);
    expect(await client.standIns("pls", ["github"], { person: "ann" })).toEqual({
      person: "ann",
      standIns: { github: "nst_abc" },
      agentId: 7,
      expiresIn: 300,
    });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/credentials/stand-ins",
      body: { agent: "pls", credentials: ["github"], person: "ann" },
    });
    await client.standIns(7, ["github"]);
    expect(api.requests.at(-1)?.body).toEqual({ agent: 7, credentials: ["github"] });
  });
});

describe("run summary and fork", () => {
  const runRow = {
    id: 50,
    subagent_id: 7,
    status: "pending",
    trigger_type: "fork",
    input: {},
    inserted_at: "2026-10-15T00:00:00Z",
    updated_at: "2026-10-15T00:00:00Z",
  };

  it("gets a run's summary as the server sends it", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/runs/45/summary", [
      { status: 200, body: { data: { steps: 3, tools: ["echo"] } } },
    ]);
    expect(await client.runs.summary(45)).toEqual({ steps: 3, tools: ["echo"] });
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/runs/45/summary" });
  });

  it("forks a run, sending only the options given", async () => {
    const { client, api } = makeClient();
    const reply = {
      status: 201,
      body: { status: "accepted", run_id: 50, subagent_id: 8, data: runRow },
    };
    api.scripted.set("POST /api/v2/runs/45/fork", [reply, reply]);
    const fork = await client.runs.fork(45, 2, {
      message: "again",
      systemPrompt: "Be brief",
      model: "claude-x",
    });
    expect(fork).toMatchObject({ runId: 50, agentId: 8 });
    expect(fork.run.id).toBe(50);
    expect(api.requests.at(-1)).toMatchObject({ method: "POST", path: "/api/v2/runs/45/fork" });
    expect(api.requests.at(-1)?.body).toEqual({
      step: 2,
      message: "again",
      system_prompt: "Be brief",
      model: "claude-x",
    });
    await client.runs.fork(45, 0);
    expect(api.requests.at(-1)?.body).toEqual({ step: 0 });
  });

  it("throws when the step is refused", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/runs/45/fork", [{ status: 422, body: { error: "bad step" } }]);
    await expect(client.runs.fork(45, 99)).rejects.toMatchObject({ status: 422 });
  });
});

describe("tools", () => {
  it("lists tools and keeps meta", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/tools", [
      {
        status: 200,
        body: {
          data: [
            {
              name: "echo",
              description: "Echo",
              input_schema: { type: "object" },
              source: "worker",
              side_effect: true,
              pack: null,
              credentials: ["x"],
            },
          ],
          meta: { workers: 1, llm_worker: false },
        },
      },
      { status: 200, body: { data: [], meta: { workers: 0 } } },
    ]);
    const list = await client.listTools();
    expect(list.tools[0]).toEqual({
      name: "echo",
      description: "Echo",
      inputSchema: { type: "object" },
      source: "worker",
      sideEffect: true,
      pack: null,
      credentials: ["x"],
    });
    expect(list.meta).toEqual({ workers: 1, llm_worker: false });
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/tools" });
    expect(await client.listTools()).toEqual({ tools: [], meta: { workers: 0 } });
  });

  it("sends only the tools health params given", async () => {
    const { client, api } = makeClient();
    const body = { data: [{ name: "echo", calls: 4 }], meta: { days: 7 } };
    api.scripted.set("GET /api/v2/tools/health", [
      { status: 200, body },
      { status: 200, body: { ...body, meta: { days: 30 } } },
      { status: 200, body },
    ]);
    const health = await client.toolsHealth();
    expect(health).toEqual({ tools: body.data, days: 7, meta: { days: 7 } });
    expect(api.requests.at(-1)).toMatchObject({ path: "/api/v2/tools/health", query: "" });
    expect((await client.toolsHealth({ days: 30, subagentId: 7 })).days).toBe(30);
    expect(api.requests.at(-1)?.query).toBe("?days=30&subagent_id=7");
    await client.toolsHealth({ days: 1 });
    expect(api.requests.at(-1)?.query).toBe("?days=1");
  });
});

describe("run webhooks", () => {
  const hook = {
    id: 5,
    url: "https://example.com/hook",
    agent_id: null,
    events: ["run.completed"],
    enabled: true,
    inserted_at: "2026-10-15T00:00:00Z",
    updated_at: "2026-10-15T00:00:00Z",
  };

  it("creates a webhook and returns the secret once, never sending one", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/run_webhooks", [
      { status: 201, body: { data: { ...hook, secret: "whsec_x" } } },
      { status: 201, body: { data: hook } },
    ]);
    const created = await client.createRunWebhook("https://example.com/hook", {
      events: ["run.completed"],
      enabled: false,
      agent: "pls",
    });
    expect(created).toMatchObject({ id: 5, agentId: null, secret: "whsec_x" });
    expect(api.requests.at(-1)).toMatchObject({ method: "POST", path: "/api/v2/run_webhooks" });
    expect(api.requests.at(-1)?.body).toEqual({
      url: "https://example.com/hook",
      events: ["run.completed"],
      enabled: false,
      agent: "pls",
    });
    const bare = await client.createRunWebhook("https://example.com/hook");
    expect(api.requests.at(-1)?.body).toEqual({ url: "https://example.com/hook" });
    expect("secret" in bare).toBe(false);
  });

  it("lists and gets webhooks", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/run_webhooks", [{ status: 200, body: { data: [hook] } }]);
    api.scripted.set("GET /api/v2/run_webhooks/5", [{ status: 200, body: { data: hook } }]);
    expect((await client.listRunWebhooks())[0]).toMatchObject({
      id: 5,
      url: "https://example.com/hook",
      events: ["run.completed"],
      enabled: true,
      insertedAt: "2026-10-15T00:00:00Z",
    });
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/run_webhooks" });
    expect((await client.getRunWebhook(5)).id).toBe(5);
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/run_webhooks/5" });
  });

  it("updates only the fields given, including enabled=false", async () => {
    const { client, api } = makeClient();
    api.scripted.set("PATCH /api/v2/run_webhooks/5", [
      { status: 200, body: { data: { ...hook, enabled: false } } },
      { status: 200, body: { data: hook } },
    ]);
    const off = await client.updateRunWebhook(5, { enabled: false });
    expect(off.enabled).toBe(false);
    expect(api.requests.at(-1)).toMatchObject({ method: "PATCH", path: "/api/v2/run_webhooks/5" });
    expect(api.requests.at(-1)?.body).toEqual({ enabled: false });
    await client.updateRunWebhook(5, { url: "https://example.com/new", events: ["run.failed"] });
    expect(api.requests.at(-1)?.body).toEqual({
      url: "https://example.com/new",
      events: ["run.failed"],
    });
  });

  it("deletes a webhook (204)", async () => {
    const { client, api } = makeClient();
    api.scripted.set("DELETE /api/v2/run_webhooks/5", [{ status: 204, body: undefined }]);
    expect(await client.deleteRunWebhook(5)).toBeUndefined();
    expect(api.requests.at(-1)).toMatchObject({ method: "DELETE", path: "/api/v2/run_webhooks/5" });
  });

  it("tests a webhook: a 502 with a result is returned, other errors throw", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/run_webhooks/5/test", [
      { status: 200, body: { data: { status: "delivered" } } },
      { status: 502, body: { data: { status: "rejected", http_status: 500 } } },
      { status: 502, body: { data: { status: "unreachable", error: "econnrefused" } } },
      { status: 502, body: "Bad Gateway" },
      { status: 401, body: { error: "unauthorized" } },
      { status: 404, body: { error: "not found" } },
    ]);
    expect(await client.testRunWebhook(5)).toEqual({ status: "delivered" });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/run_webhooks/5/test",
    });
    expect(await client.testRunWebhook(5)).toEqual({ status: "rejected", httpStatus: 500 });
    expect(await client.testRunWebhook(5)).toEqual({
      status: "unreachable",
      error: "econnrefused",
    });
    await expect(client.testRunWebhook(5)).rejects.toMatchObject({ status: 502 });
    await expect(client.testRunWebhook(5)).rejects.toMatchObject({ status: 401 });
    await expect(client.testRunWebhook(5)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("listEvents", () => {
  const event = {
    id: 9,
    event: "deploy.done",
    payload: { env: "prod" },
    source: "api",
    agent: null,
    run_id: null,
    at: "2026-12-01T10:00:00Z",
    deliveries: [{ trigger_id: 4, status: "delivered", run_id: 31, attempts: 1, error: null }],
  };

  it("unwraps data and sends no query without filters", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/events", [{ status: 200, body: { data: [event] } }]);
    expect(await client.listEvents()).toEqual([event]);
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/events" });
    expect(api.requests.at(-1)?.query).toBe("");
  });

  it("sends event and limit when given", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/events", [{ status: 200, body: { data: [] } }]);
    expect(await client.listEvents({ event: "deploy.done", limit: 5 })).toEqual([]);
    expect(api.requests.at(-1)?.query).toBe("?event=deploy.done&limit=5");
  });
});

describe("run groups", () => {
  const base = {
    id: 3,
    agent_id: 7,
    name: "nightly",
    status: "open",
    budget_usd: "12.50",
    metadata: { k: 1 },
    created_by: null,
    closed_at: null,
    inserted_at: "2026-12-01T10:00:00Z",
  };
  const detail = {
    ...base,
    runs: { running: 3, completed: 12 },
    spent_usd: "1.25",
    unpriced: [{ model: "x-1", input_tokens: 10, output_tokens: 5 }],
  };
  const group = {
    id: 3,
    agentId: 7,
    name: "nightly",
    status: "open",
    budgetUsd: "12.50",
    metadata: { k: 1 },
    createdBy: null,
    closedAt: null,
    insertedAt: "2026-12-01T10:00:00Z",
  };
  const groupDetail = {
    ...group,
    runs: { running: 3, completed: 12 },
    spentUsd: "1.25",
    unpriced: [{ model: "x-1", inputTokens: 10, outputTokens: 5 }],
  };

  it("listRunGroups sends status only when given", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/agents/pls/groups", [
      { status: 200, body: { data: [base] } },
      { status: 200, body: { data: [] } },
    ]);
    expect(await client.listRunGroups("pls")).toEqual([group]);
    expect(api.requests.at(-1)?.query).toBe("");
    expect(await client.listRunGroups("pls", { status: "over_budget" })).toEqual([]);
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/agents/pls/groups" });
    expect(api.requests.at(-1)?.query).toBe("?status=over_budget");
  });

  it("createRunGroup sends only the keys given, snake_case", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/agents/pls/groups", [
      { status: 201, body: { data: detail } },
      { status: 201, body: { data: detail } },
    ]);
    expect(
      await client.createRunGroup("pls", {
        name: "nightly",
        budgetUsd: "12.50",
        metadata: { k: 1 },
      }),
    ).toEqual(groupDetail);
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/agents/pls/groups",
      body: { name: "nightly", budget_usd: "12.50", metadata: { k: 1 } },
    });
    await client.createRunGroup("pls");
    expect(api.requests.at(-1)?.body).toEqual({});
  });

  it("getRunGroup encodes ids and parses the detail", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/agents/a%20b/groups/g%2F1", [
      { status: 200, body: { data: detail } },
    ]);
    expect(await client.getRunGroup("a b", "g/1")).toEqual(groupDetail);
    expect(api.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v2/agents/a%20b/groups/g%2F1",
    });
  });

  it("updateRunGroup sends present keys, even null, and omits absent ones", async () => {
    const { client, api } = makeClient();
    api.scripted.set("PATCH /api/v2/agents/pls/groups/3", [
      { status: 200, body: { data: { ...detail, budget_usd: null, name: null } } },
      { status: 200, body: { data: detail } },
    ]);
    const out = await client.updateRunGroup("pls", 3, { budgetUsd: null, name: null });
    expect(out).toMatchObject({ budgetUsd: null, name: null });
    expect(api.requests.at(-1)).toMatchObject({
      method: "PATCH",
      path: "/api/v2/agents/pls/groups/3",
      body: { budget_usd: null, name: null },
    });
    expect(api.requests.at(-1)?.body).not.toHaveProperty("metadata");
    await client.updateRunGroup("pls", 3, { metadata: {} });
    expect(api.requests.at(-1)?.body).toEqual({ metadata: {} });
  });

  it("listRunGroupRuns sends status and limit and parses runs", async () => {
    const { client, api } = makeClient();
    const run = {
      id: 31,
      subagent_id: 7,
      status: "running",
      group_id: 3,
      inserted_at: "2026-12-01T10:00:00Z",
    };
    api.scripted.set("GET /api/v2/agents/pls/groups/3/runs", [
      { status: 200, body: { data: [run] } },
      { status: 200, body: { data: [] } },
    ]);
    const runs = await client.listRunGroupRuns("pls", 3, { status: "running", limit: 50 });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ id: 31, agentId: 7, status: "running" });
    expect(api.requests.at(-1)?.query).toBe("?status=running&limit=50");
    await client.listRunGroupRuns("pls", 3);
    expect(api.requests.at(-1)?.query).toBe("");
  });

  it("closeRunGroup POSTs without a body", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/agents/pls/groups/3/close", [
      { status: 200, body: { data: { ...detail, status: "closed" } } },
    ]);
    expect(await client.closeRunGroup("pls", 3)).toMatchObject({ status: "closed" });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/agents/pls/groups/3/close",
    });
  });

  it("cancelRunGroup POSTs without a body", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/agents/pls/groups/3/cancel", [
      { status: 200, body: { data: { ...detail, status: "cancelled" } } },
    ]);
    expect(await client.cancelRunGroup("pls", 3)).toMatchObject({ status: "cancelled" });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/agents/pls/groups/3/cancel",
    });
  });
});

describe("creator keys and key rotation", () => {
  const creator = { kind: "api", agents: "created" };
  const data = { name: "bot key", scope: creator, inserted_at: "t" };

  it("createCreatorKey POSTs the name and returns the token", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/creator_keys", [
      { status: 201, body: { data: { ...data, token: "nrn_c" } } },
    ]);
    expect(await client.createCreatorKey("bot key")).toEqual({
      name: "bot key",
      scope: creator,
      insertedAt: "t",
      token: "nrn_c",
    });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/creator_keys",
      body: { name: "bot key" },
    });
  });

  it("listCreatorKeys GETs the keys without tokens", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/creator_keys", [{ status: 200, body: { data: [data] } }]);
    const keys = await client.listCreatorKeys();
    expect(keys).toEqual([{ name: "bot key", scope: creator, insertedAt: "t" }]);
    expect(keys[0]).not.toHaveProperty("token");
    expect(api.requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v2/creator_keys" });
  });

  it("deleteCreatorKey DELETEs by encoded name", async () => {
    const { client, api } = makeClient();
    api.scripted.set("DELETE /api/v2/creator_keys/bot%20key", [{ status: 204, body: undefined }]);
    expect(await client.deleteCreatorKey("bot key")).toBeUndefined();
    expect(api.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/api/v2/creator_keys/bot%20key",
    });
  });

  const withSpend = {
    ...data,
    spend_caps: { hourly_usd: "1.5", daily_usd: null },
    spend: { hourly: { spent_usd: "0.2500", resets_at: "t2" } },
  };
  const parsedWithSpend = {
    name: "bot key",
    scope: creator,
    insertedAt: "t",
    spendCaps: { hourlyUsd: "1.5", dailyUsd: null },
    spend: { hourly: { spentUsd: "0.2500", resetsAt: "t2" } },
  };

  it("getCreatorKey GETs by encoded name and returns the spend", async () => {
    const { client, api } = makeClient();
    api.scripted.set("GET /api/v2/creator_keys/bot%20key", [
      { status: 200, body: { data: withSpend } },
    ]);
    expect(await client.getCreatorKey("bot key")).toEqual(parsedWithSpend);
    expect(api.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v2/creator_keys/bot%20key",
    });
  });

  it("updateCreatorKey PATCHes spend_caps by encoded name", async () => {
    const { client, api } = makeClient();
    api.scripted.set("PATCH /api/v2/creator_keys/bot%20key", [
      { status: 200, body: { data: withSpend } },
    ]);
    const key = await client.updateCreatorKey("bot key", {
      spendCaps: { hourlyUsd: 1.5, dailyUsd: 10 },
    });
    expect(key).toEqual(parsedWithSpend);
    expect(api.requests.at(-1)).toMatchObject({
      method: "PATCH",
      path: "/api/v2/creator_keys/bot%20key",
      body: { spend_caps: { hourly_usd: 1.5, daily_usd: 10 } },
    });
  });

  it("updateCreatorKey sends null to remove a cap and omits absent caps", async () => {
    const { client, api } = makeClient();
    api.scripted.set("PATCH /api/v2/creator_keys/bot%20key", [
      { status: 200, body: { data: withSpend } },
      { status: 200, body: { data: withSpend } },
    ]);
    await client.updateCreatorKey("bot key", { spendCaps: { dailyUsd: null } });
    expect(api.requests.at(-1)?.body).toEqual({ spend_caps: { daily_usd: null } });
    await client.updateCreatorKey("bot key", { spendCaps: { hourlyUsd: 2 } });
    expect(api.requests.at(-1)?.body).toEqual({ spend_caps: { hourly_usd: 2 } });
  });

  it("rotateCreatorKey POSTs by encoded name and returns the new token", async () => {
    const { client, api } = makeClient();
    api.scripted.set("POST /api/v2/creator_keys/bot%20key/rotate", [
      { status: 200, body: { data: { ...data, token: "nrn_new" } } },
    ]);
    expect(await client.rotateCreatorKey("bot key")).toEqual({
      name: "bot key",
      scope: creator,
      insertedAt: "t",
      token: "nrn_new",
    });
    expect(api.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v2/creator_keys/bot%20key/rotate",
    });
  });

  it("rotateKey POSTs by encoded name and returns the new token", async () => {
    const { client, api } = makeClient();
    const all = { kind: "api", agents: "all" };
    api.scripted.set("POST /api/v2/keys/ci/rotate", [
      { status: 200, body: { data: { name: "ci", scope: all, inserted_at: "t", token: "nrn_r" } } },
    ]);
    expect(await client.rotateKey("ci")).toEqual({
      name: "ci",
      scope: all,
      insertedAt: "t",
      token: "nrn_r",
    });
    expect(api.requests.at(-1)).toMatchObject({ method: "POST", path: "/api/v2/keys/ci/rotate" });
  });
});
