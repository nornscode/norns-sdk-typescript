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
