import { Socket, type SocketConnectOption } from "phoenix";
import type { InputPolicy } from "./agent.js";
import { type AgentDefinition, agentBody, agentList } from "./agent.js";
import { AsyncQueue } from "./async-queue.js";
import {
  NornsApiError,
  NornsError,
  NornsTimeoutError,
  NotFoundError,
  StreamClosedError,
} from "./errors.js";
import type {
  ApiKey,
  ApiKeyScope,
  ApiKeyWithSpend,
  ConnectedWorker,
  Connection,
  ConnectionBinding,
  ConnectionDetail,
  ConnectionMessage,
  ConnectionRoute,
  Connector,
  CreateConnectionOptions,
  CreateConnectionRouteOptions,
  CreateCredentialOptions,
  CreatedApiKey,
  CreateHookOptions,
  CreateKeyOptions,
  CreateOAuthProviderOptions,
  CreateRunGroupOptions,
  CreateServerlessWorkerOptions,
  CreateTriggerOptions,
  Credential,
  DeleteSessionOptions,
  EventDelivery,
  EventRecord,
  FireTriggerResult,
  Hook,
  ListEventsOptions,
  ListRunGroupRunsOptions,
  ListRunGroupsOptions,
  ListSessionsOptions,
  ListTriggersOptions,
  OAuthGrant,
  OAuthProvider,
  RouteMatch,
  RunGroup,
  RunGroupDetail,
  RunGroupUnpriced,
  SendEventResult,
  ServerlessWorker,
  ServerlessWorkerTool,
  Session,
  SessionRun,
  StandIns,
  StandInsOptions,
  Trigger,
  UpdateConnectionOptions,
  UpdateCreatorKeyOptions,
  UpdateCredentialOptions,
  UpdateHookOptions,
  UpdateOAuthProviderOptions,
  UpdateRunGroupOptions,
  UpdateServerlessWorkerOptions,
  UpdateSessionOptions,
  UpdateTriggerOptions,
  WakeServerlessWorkerResult,
} from "./types.js";
import {
  type AgentDefinitionVersion,
  type AgentInfo,
  type AgentRecord,
  type AgentRecordDetail,
  type AgentSpend,
  type AgentStatus,
  type AppAgent,
  type Conversation,
  type ForkResult,
  type Goal,
  type GoalEntry,
  type GoalMetric,
  type GoalStatus,
  type Grant,
  type Grants,
  type MessageResult,
  type Milestone,
  type Outcome,
  type RestoredAgent,
  type Run,
  type RunEvent,
  type RunStatus,
  type RunSummary,
  type RunWebhook,
  type RunWebhookTestResult,
  type StreamEvent,
  TERMINAL_EVENTS,
  type ToolHealth,
  type ToolInfo,
  type ToolList,
  type ToolsHealth,
  type WaitingFor,
} from "./types.js";

/** A class that behaves like the browser `WebSocket`; the global one by default. */
export type WebSocketConstructor = new (url: string, protocols?: string | string[]) => object;

export interface NornsClientOptions {
  /** The Norns base URL. Defaults to `NORNS_URL`. */
  url?: string;
  /** The tenant's bearer token. Defaults to `NORNS_API_KEY`. */
  apiKey?: string;
  /** Replace the global `fetch`, for tests or custom transport. */
  fetch?: typeof globalThis.fetch;
  /** Replace the global `WebSocket` for streams. */
  transport?: WebSocketConstructor;
  /** Extra options for the Phoenix socket that streams use. */
  socketOptions?: Partial<SocketConnectOption>;
}

/** An agent's id, or its name. */
export type AgentRef = number | string;

export interface SendMessageOptions {
  /** Key for multi-turn conversations, e.g. a Slack user id. */
  conversationKey?: string;
  /** Opaque context stored on the run. */
  context?: Record<string, unknown>;
  /** Pin the run to a gard. */
  gardId?: number;
  /** A short label for where it came from (`"slack"`, `"web"`), recorded as the run's origin. */
  source?: string;
  /**
   * The run that started this one, e.g. `context.runId` in a tool. Shown on
   * the dashboard as one story. A run in another Agent is left off.
   */
  originRunId?: number;
  /** `"queue"`, `"steer"` or `"interrupt"` for this message only; else the agent's own policy. */
  inputPolicy?: InputPolicy;
  /**
   * Poll until the run completes, fails, or parks on a question. A parked
   * agent is waiting on you, so the wait ends there too. A run superseded
   * under steer is followed to the run that took over; `runId` on the
   * result is that run. Several sends can end on the same run, so post a
   * run's answer once per `runId`.
   */
  wait?: boolean;
  /** How long to wait, with `wait`. Default 30 seconds. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface StreamOptions {
  conversationKey?: string;
  context?: Record<string, unknown>;
  gardId?: number;
  source?: string;
  originRunId?: number;
  inputPolicy?: InputPolicy;
  /** Give up if no event arrives for this long. Default 2 minutes. */
  idleTimeoutMs?: number;
  signal?: AbortSignal;
}

export interface ListRunsOptions {
  /** How many the server returns, most recent first. Default 50. */
  limit?: number;
  status?: RunStatus;
  agentId?: number;
  /** Runs whose newest outcome has this label, or `"any"` (has one) or `"none"`. */
  outcome?: string;
}

export interface ForkRunOptions {
  /** Appended as a new user turn after the history up to the step. */
  message?: string;
  /** Overrides the original's system prompt; creates a variant subagent. */
  systemPrompt?: string;
  /** Overrides the original's model; creates a variant subagent. */
  model?: string;
}

export interface ToolsHealthOptions {
  /** The window in days. The server defaults to 7 and caps it at 90. */
  days?: number;
  /** Narrow to one subagent. */
  subagentId?: number;
}

export interface CreateRunWebhookOptions {
  /** A subset of `run.waiting`, `run.completed`, `run.failed`, `run.superseded`. */
  events?: string[];
  enabled?: boolean;
  /** An Agent's id or slug. A key over every Agent may leave it out: the webhook then hears them all. */
  agent?: AgentRef;
}

export interface UpdateRunWebhookOptions {
  url?: string;
  events?: string[];
  /** `false` disables it. */
  enabled?: boolean;
}

export interface RecordOutcomeOptions {
  /** Higher is better. */
  score?: number;
  text?: string;
  /** A key the run already has is not recorded twice. */
  key?: string;
}

/**
 * A channel: a way in. A plain one names the subagents it reaches (an app
 * runs it itself). One that names a `connection` is a binding: Norns routes
 * that connection's messages to `subagent` and sends the replies back.
 */
export interface ChannelSpec {
  name: string;
  to?: string[];
  connection?: string;
  subagent?: string;
  match?: { dm?: boolean; mention?: boolean; chats?: string[]; senders?: string[] };
  conversation?: "thread" | "chat" | "sender";
}

/** Channels as `{ name: [subagents] }`, or a list of channel specs. */
export type Channels = Record<string, string[]> | ChannelSpec[];

export interface DefineOptions {
  channels?: Channels;
  /** The Agent's display name, when the push creates it. */
  name?: string;
}

/** What a definition push answers. */
export interface DefineResult {
  agent: AppAgent;
  version: number;
  changed: boolean;
  diff: Record<string, unknown>;
  summary: string | null;
  /** Subagents dropped from the definition but kept because a run is under way. */
  kept: string[];
  subagents: AgentInfo[];
}

export interface GrantOptions {
  /** An ISO 8601 time; the grant lapses then. */
  expiresAt?: string;
}

export interface GoalMetricInput {
  name: string;
  unit?: string;
  target?: number;
  direction?: "up" | "down";
}

export interface GoalMilestoneInput {
  title: string;
  check?: string;
  /** ISO 8601. */
  dueAt?: string;
  needsApproval?: boolean;
}

/** A goal for `createGoal()`. One open goal per subagent. */
export interface NewGoal {
  /** The subagent (name or id) that works toward it. */
  subagent: AgentRef;
  title: string;
  target: string;
  doneWhen?: string[];
  metric?: GoalMetricInput;
  /** ISO 8601. */
  deadline?: string;
  budgetUsd?: number;
  statusNote?: string;
  milestones?: GoalMilestoneInput[];
  /** Start each scheduled run in a new conversation (the server default is on). */
  freshRuns?: boolean;
  /** A subagent that grades each milestone's evidence. */
  checker?: string;
  reviewCron?: string;
  reviewTimezone?: string;
  /** Give the goal a read-only public page. */
  public?: boolean;
  /** Tools whose arguments and results the public page shows. */
  publicTools?: string[];
}

/** Changes for `updateGoal()`; a field left out is unchanged. */
export interface GoalChanges {
  title?: string;
  target?: string;
  doneWhen?: string[];
  metric?: GoalMetricInput;
  deadline?: string | null;
  budgetUsd?: number | null;
  statusNote?: string;
  status?: Exclude<GoalStatus, "missed">;
  addMilestones?: GoalMilestoneInput[];
  /** Milestone ids. */
  dropMilestones?: number[];
  freshRuns?: boolean;
  /** `""` removes the checker. */
  checker?: string;
  reviewCron?: string | null;
  reviewTimezone?: string;
  /** `false` turns the public page off and kills its link. */
  public?: boolean;
  publicTools?: string[];
}

export interface ListGoalsOptions {
  /** One status, or several comma-separated (`"active,paused"`). */
  status?: string;
}

export interface GoalEntriesOptions {
  kind?: string;
  limit?: number;
  /** Only entries older than this entry id, to page back. */
  beforeId?: number;
}

/** A spend cap in dollars (a number or decimal string); `null` removes it. */
export type SpendCap = number | string | null;

const WAIT_STOPS: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "error",
  "waiting",
  "superseded",
]);

/**
 * Talks to Norns from application code: sends messages, reads runs, streams
 * events. For serving an agent, see `NornsWorker`.
 *
 *     const client = new NornsClient({ url, apiKey });
 *     const result = await client.sendMessage("support-bot", "Where's my order?", { wait: true });
 */
export class NornsClient {
  readonly url: string;
  readonly #apiKey: string;
  readonly #fetch: typeof globalThis.fetch;
  readonly #transport: WebSocketConstructor | undefined;
  readonly #socketOptions: Partial<SocketConnectOption>;

  constructor(options: NornsClientOptions = {}) {
    this.url = resolveUrl(options.url);
    this.#apiKey = resolveApiKey(options.apiKey);
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#transport = options.transport;
    this.#socketOptions = options.socketOptions ?? {};
  }

  // --- Agents ---

  readonly agents = {
    list: async (): Promise<AgentInfo[]> => {
      const res = await this.#request<{ data: Record<string, unknown>[] }>(
        "GET",
        "/api/v2/subagents",
      );
      return res.data.map(parseAgent);
    },

    /** By id, or by name. */
    get: async (agent: AgentRef): Promise<AgentInfo> => {
      if (typeof agent === "number") {
        const res = await this.#request<{ data: Record<string, unknown> }>(
          "GET",
          `/api/v2/subagents/${agent}`,
        );
        return parseAgent(res.data);
      }
      const found = (await this.agents.list()).find((a) => a.name === agent);
      if (!found) throw new NotFoundError(`Agent '${agent}'`);
      return found;
    },

    /**
     * Create the agent, or update it to match the definition if it exists,
     * so code changes are always picked up. The worker does this on start.
     */
    ensure: async (definition: AgentDefinition): Promise<AgentInfo> => {
      const body = agentBody(definition);
      const existing = (await this.agents.list()).find((a) => a.name === definition.name);
      if (existing) {
        const res = await this.#request<{ data: Record<string, unknown> }>(
          "PUT",
          `/api/v2/subagents/${existing.id}`,
          { body },
        );
        return parseAgent(res.data);
      }
      const res = await this.#request<{ data: Record<string, unknown> }>(
        "POST",
        "/api/v2/subagents",
        {
          body,
        },
      );
      return parseAgent(res.data);
    },

    /**
     * Archive a subagent ("agents" here are subagents). Throws `NornsApiError`
     * (409) if it has an active run, unless `force` is true.
     */
    delete: async (agent: AgentRef, options: { force?: boolean } = {}): Promise<void> => {
      const agentId = await this.#resolveAgentId(agent);
      await this.#request("DELETE", `/api/v2/subagents/${encodeURIComponent(String(agentId))}`, {
        query: options.force ? { force: "true" } : undefined,
      });
    },

    /**
     * Bring an archived subagent back. Throws `NornsApiError` (409) if a live
     * subagent now has its name, or its Agent is archived.
     */
    restore: async (agent: AgentRef): Promise<AgentInfo> => {
      const agentId = await this.#resolveAgentId(agent);
      const res = await this.#request<{ data: Record<string, unknown> }>(
        "POST",
        `/api/v2/subagents/${encodeURIComponent(String(agentId))}/restore`,
      );
      return parseAgent(res.data);
    },

    /** The live process state of a subagent; `status` is `"stopped"` when none is running. */
    status: async (agent: AgentRef): Promise<AgentStatus> => {
      const agentId = await this.#resolveAgentId(agent);
      const res = await this.#request<{ data: Record<string, unknown> }>(
        "GET",
        `/api/v2/subagents/${encodeURIComponent(String(agentId))}/status`,
      );
      return parseAgentStatus(res.data);
    },

    /** Every run of a subagent. The server takes no filters or paging here. */
    runs: async (agent: AgentRef): Promise<Run[]> => {
      const agentId = await this.#resolveAgentId(agent);
      const res = await this.#request<{ data: Record<string, unknown>[] }>(
        "GET",
        `/api/v2/subagents/${encodeURIComponent(String(agentId))}/runs`,
      );
      return res.data.map(parseRun);
    },
  };

  // --- Messages ---

  /**
   * Send a message to an agent. Returns at once with the run id, or, with
   * `wait`, once the run completes, fails, or parks on a question.
   */
  async sendMessage(
    agent: AgentRef,
    content: string,
    options: SendMessageOptions = {},
  ): Promise<MessageResult> {
    const agentId = await this.#resolveAgentId(agent);
    const runId = await this.#post(agentId, content, options);

    if (!options.wait) {
      return {
        runId,
        status: "accepted",
        output: null,
        conversationKey: options.conversationKey,
        isWaiting: false,
        isSuperseded: false,
        waitingFor: null,
      };
    }

    const run = await this.#waitForRun(runId, options.timeoutMs ?? 30_000, options.signal);
    return {
      runId: run.id,
      status: run.status,
      output: run.output,
      conversationKey: options.conversationKey,
      isWaiting: run.status === "waiting",
      isSuperseded: run.status === "superseded",
      waitingFor: run.waitingFor,
    };
  }

  /**
   * Send a message and iterate the run's events as they happen, until it
   * completes or errors.
   *
   *     for await (const event of client.stream("researcher", "Summarise this")) {
   *       if (event.type === "completed") console.log(event.data.output);
   *     }
   */
  async *stream(
    agent: AgentRef,
    content: string,
    options: StreamOptions = {},
  ): AsyncGenerator<StreamEvent, void, undefined> {
    const agentId = await this.#resolveAgentId(agent);
    const runId = await this.#post(agentId, content, options);
    yield* this.#watch(agentId, runId, options);
  }

  // --- Runs ---

  readonly runs = {
    get: async (runId: number): Promise<Run> => {
      const res = await this.#request<{ data: Record<string, unknown> }>(
        "GET",
        `/api/v2/runs/${runId}`,
      );
      return parseRun(res.data);
    },

    /**
     * The tenant's runs, most recent first. Use it to find runs nobody holds
     * a handle to, above all the ones parked on an `ask_human` question:
     *
     *     for (const run of await client.runs.list({ status: "waiting" })) {
     *       console.log(run.id, run.waitingFor?.question);
     *     }
     *
     * `status` and `agentId` are sent to the server, which filters before
     * applying `limit`. (A Norns older than the filters ignores them, so
     * the page is filtered here as well.)
     */
    list: async (options: ListRunsOptions = {}): Promise<Run[]> => {
      const query: Record<string, string | number> = { limit: options.limit ?? 50 };
      if (options.status) query.status = options.status;
      if (options.agentId !== undefined) query.subagent_id = options.agentId;
      if (options.outcome !== undefined) query.outcome = options.outcome;
      const res = await this.#request<{ data: Record<string, unknown>[] }>("GET", "/api/v2/runs", {
        query,
      });
      let runs = res.data.map(parseRun);
      if (options.status) runs = runs.filter((r) => r.status === options.status);
      if (options.agentId !== undefined) runs = runs.filter((r) => r.agentId === options.agentId);
      return runs;
    },

    events: async (runId: number): Promise<RunEvent[]> => {
      const res = await this.#request<{ data: Record<string, unknown>[] }>(
        "GET",
        `/api/v2/runs/${runId}/events`,
      );
      return res.data.map(parseEvent);
    },

    /**
     * Answer a run parked on an `ask_human` question. Sending the agent a
     * normal message does the same and is usually what a chat client wants;
     * this targets one specific run.
     */
    reply: async (runId: number, answer: string): Promise<void> => {
      await this.#request("POST", `/api/v2/runs/${runId}/reply`, { body: { answer } });
    },

    /**
     * Record how a run turned out, any time after it: a short label
     * (`"good"`, `"performed"`), an optional score (higher is better) and
     * note. The agent's history tools see outcomes, so it can look up what
     * worked.
     *
     *     await client.runs.recordOutcome(runId, "performed", { score: 4.5, key: `post-${id}` });
     */
    recordOutcome: async (
      runId: number,
      label: string,
      options: RecordOutcomeOptions = {},
    ): Promise<Outcome> => {
      const body: Record<string, unknown> = { label };
      if (options.score !== undefined) body.score = options.score;
      if (options.text !== undefined) body.text = options.text;
      if (options.key !== undefined) body.key = options.key;
      const res = await this.#request<{ data: Record<string, unknown> }>(
        "POST",
        `/api/v2/runs/${runId}/outcomes`,
        { body },
      );
      return parseOutcome(res.data);
    },

    /** A run's outcomes, oldest first. */
    outcomes: async (runId: number): Promise<Outcome[]> => {
      const res = await this.#request<{ data: Record<string, unknown>[] }>(
        "GET",
        `/api/v2/runs/${runId}/outcomes`,
      );
      return res.data.map(parseOutcome);
    },

    /**
     * A fixed-size account of what a run did (a few KB, however long the
     * run). Use it instead of `events()` when the whole log is more than you
     * need. The server's summary is returned as is.
     */
    summary: async (runId: number): Promise<RunSummary> => {
      const res = await this.#request<{ data: RunSummary }>(
        "GET",
        `/api/v2/runs/${encodeURIComponent(String(runId))}/summary`,
      );
      return res.data;
    },

    /**
     * Fork a run at `step`: a new run, in a fresh conversation, that starts
     * from the original's history up to that step. `message` is appended as
     * a new user turn; `systemPrompt` or `model` override the original's and
     * create a variant subagent. The server answers 422 (`NornsApiError`)
     * for a negative step or one beyond the run's last.
     *
     *     const fork = await client.runs.fork(42, 3, { message: "Try the other approach" });
     */
    fork: async (
      runId: number,
      step: number,
      options: ForkRunOptions = {},
    ): Promise<ForkResult> => {
      const body: Record<string, unknown> = { step };
      if (options.message !== undefined) body.message = options.message;
      if (options.systemPrompt !== undefined) body.system_prompt = options.systemPrompt;
      if (options.model !== undefined) body.model = options.model;
      const res = await this.#request<ForkRunResponse>(
        "POST",
        `/api/v2/runs/${encodeURIComponent(String(runId))}/fork`,
        { body },
      );
      return { runId: res.run_id, agentId: res.subagent_id, run: parseRun(res.data) };
    },

    /** Cancel a run under way. */
    cancel: async (runId: number): Promise<void> => {
      await this.#request("POST", `/api/v2/runs/${runId}/cancel`);
    },

    /** Re-run a finished or failed run's message. Returns the new run id. */
    retry: async (runId: number): Promise<number> => {
      const res = await this.#request<{ run_id: number }>("POST", `/api/v2/runs/${runId}/retry`);
      return res.run_id;
    },

    /** Iterate an existing run's events as they happen, until it finishes. */
    watch: (
      runId: number,
      options: Pick<StreamOptions, "idleTimeoutMs" | "signal"> = {},
    ): AsyncGenerator<StreamEvent, void, undefined> => {
      const self = this;
      return (async function* () {
        const run = await self.runs.get(runId);
        yield* self.#watch(run.agentId, runId, options);
      })();
    },
  };

  // --- The Agent (the app: its whole definition, pause, spend) ---

  /**
   * Declare an Agent's subagents in one call, as its next version (`agent`
   * is its slug, e.g. `"pls"`). Creates or updates each subagent and
   * archives the ones an earlier push declared that this one leaves out.
   * `channels` names the ways in. A key over every Agent creates the Agent
   * if the slug is new.
   *
   *     await client.define("pls", [manager, helper], { channels: { web: ["manager"] } });
   */
  async define(
    agent: string,
    subagents: AgentDefinition | AgentDefinition[],
    options: DefineOptions = {},
  ): Promise<DefineResult> {
    const body = definitionBody(agentList(subagents), options);
    const res = await this.#request<{ data: Record<string, unknown> }>(
      "PUT",
      `/api/v2/agents/${encodeURIComponent(agent)}`,
      { body },
    );
    const d = res.data;
    return {
      agent: parseAppAgent((d.agent as Raw) ?? {}),
      version: d.version as number,
      changed: Boolean(d.changed),
      diff: (d.diff as Raw) ?? {},
      summary: (d.summary as string | null) ?? null,
      kept: (d.kept as string[]) ?? [],
      subagents: ((d.subagents as Raw[]) ?? []).map(parseAgent),
    };
  }

  /**
   * Pause an Agent: runs under way are cancelled, messages and hook
   * deliveries are held, schedules skip, until `resume`.
   */
  async pause(agent: AgentRef): Promise<AppAgent> {
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/pause`,
    );
    return parseAppAgent(res.data);
  }

  /** Resume a paused Agent; what was held is delivered now. */
  async resume(agent: AgentRef): Promise<AppAgent> {
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/resume`,
    );
    return parseAppAgent(res.data);
  }

  /** This UTC hour's and today's model spend, against the caps. */
  async spend(agent: AgentRef): Promise<AgentSpend> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/spend`,
    );
    return {
      hourly: parseSpendWindow(res.data.hourly),
      daily: parseSpendWindow(res.data.daily),
      paused: Boolean(res.data.paused),
    };
  }

  /**
   * Cap an Agent's model spend in dollars per UTC hour and day. A cap left
   * out is unchanged; `null` removes it. Over a cap, the run fails
   * `budget_exceeded` and the Agent pauses until the window ends. Needs a
   * key over every Agent.
   */
  async setSpendCaps(
    agent: AgentRef,
    caps: { hourlyUsd?: SpendCap; dailyUsd?: SpendCap },
  ): Promise<AppAgent> {
    const spendCaps: Record<string, string | null> = {};
    if (caps.hourlyUsd !== undefined) spendCaps.hourly_usd = usd(caps.hourlyUsd);
    if (caps.dailyUsd !== undefined) spendCaps.daily_usd = usd(caps.dailyUsd);
    const res = await this.#request<{ data: Raw }>(
      "PATCH",
      `/api/v2/agents/${encodeURIComponent(String(agent))}`,
      { body: { spend_caps: spendCaps } },
    );
    return parseAppAgent(res.data);
  }

  // --- Grants: who may ask whom ---

  /**
   * Let `fromAgent` ask `agent` at `door` (one of `agent`'s declared doors).
   * Made with a key that can see `agent`: the Agent being asked decides.
   *
   *     await client.grant("pls", "other-agent", "support");
   */
  async grant(
    agent: AgentRef,
    fromAgent: string,
    door: string,
    options: GrantOptions = {},
  ): Promise<Grant> {
    const body: Record<string, unknown> = { from: fromAgent, door };
    if (options.expiresAt !== undefined) body.expires_at = options.expiresAt;
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/grants`,
      { body },
    );
    return parseGrant(res.data);
  }

  /** An Agent's doors, who may ask it (`incoming`) and whom it may ask (`outgoing`). */
  async listGrants(agent: AgentRef): Promise<Grants> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/grants`,
    );
    return {
      doors: (res.data.doors as unknown[]) ?? [],
      incoming: ((res.data.incoming as Raw[]) ?? []).map(parseGrant),
      outgoing: ((res.data.outgoing as Raw[]) ?? []).map(parseGrant),
    };
  }

  /** Revoke a grant on `agent`, by the id `grant()` or `listGrants()` gave. */
  async revokeGrant(agent: AgentRef, grantId: number): Promise<void> {
    await this.#request(
      "DELETE",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/grants/${encodeURIComponent(String(grantId))}`,
    );
  }

  // --- Goals ---

  /**
   * Give a subagent a goal to work toward over many runs. While it is
   * active, every run of that subagent carries it in its prompt. One open
   * goal per subagent.
   *
   *     await client.createGoal("pls", {
   *       subagent: "growth-daily",
   *       title: "Reach 1,000 followers",
   *       target: "The account has 1,000 followers in 30 days.",
   *       metric: { name: "followers", target: 1000 },
   *       milestones: [{ title: "First 100", check: "followers >= 100" }],
   *     });
   */
  async createGoal(agent: AgentRef, goal: NewGoal): Promise<Goal> {
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/goals`,
      { body: { subagent: goal.subagent, ...goalFields(goal) } },
    );
    return parseGoal(res.data);
  }

  /** An Agent's goals, newest first. */
  async listGoals(agent: AgentRef, options: ListGoalsOptions = {}): Promise<Goal[]> {
    const query: Record<string, string> = {};
    if (options.status) query.status = options.status;
    const res = await this.#request<{ data: Raw[] }>(
      "GET",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/goals`,
      { query },
    );
    return res.data.map(parseGoal);
  }

  /** One goal in full: milestones, status note, metric readings, spend and recent changes. */
  async getGoal(agent: AgentRef, goalId: number): Promise<Goal> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/goals/${encodeURIComponent(String(goalId))}`,
    );
    return parseGoal(res.data);
  }

  /** Change a goal as a person: any field, its `status`, or add or drop milestones. */
  async updateGoal(agent: AgentRef, goalId: number, changes: GoalChanges): Promise<Goal> {
    const res = await this.#request<{ data: Raw }>(
      "PATCH",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/goals/${encodeURIComponent(String(goalId))}`,
      { body: goalFields(changes) },
    );
    return parseGoal(res.data);
  }

  /** A goal's log, newest first: notes, metric readings, milestones, status changes. */
  async goalEntries(
    agent: AgentRef,
    goalId: number,
    options: GoalEntriesOptions = {},
  ): Promise<GoalEntry[]> {
    const query: Record<string, string | number> = {};
    if (options.kind) query.kind = options.kind;
    if (options.limit !== undefined) query.limit = options.limit;
    if (options.beforeId !== undefined) query.before_id = options.beforeId;
    const res = await this.#request<{ data: Raw[] }>(
      "GET",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/goals/${encodeURIComponent(String(goalId))}/entries`,
      { query },
    );
    return res.data.map(parseGoalEntry);
  }

  /** Approve a milestone awaiting a person, or send it back with a note. Returns the goal. */
  async decideMilestone(
    agent: AgentRef,
    goalId: number,
    milestoneId: number,
    approve: boolean,
    options: { note?: string } = {},
  ): Promise<Goal> {
    const body: Record<string, unknown> = { approve };
    if (options.note !== undefined) body.note = options.note;
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/goals/${encodeURIComponent(String(goalId))}/milestones/${encodeURIComponent(String(milestoneId))}/decide`,
      { body },
    );
    return parseGoal(res.data);
  }

  // --- Conversations ---

  readonly conversations = {
    list: async (agent: AgentRef): Promise<Conversation[]> => {
      const agentId = await this.#resolveAgentId(agent);
      const res = await this.#request<{ data: Record<string, unknown>[] }>(
        "GET",
        `/api/v2/subagents/${agentId}/conversations`,
      );
      return res.data.map(parseConversation);
    },

    get: async (agent: AgentRef, key: string): Promise<Conversation> => {
      const agentId = await this.#resolveAgentId(agent);
      const res = await this.#request<{ data: Record<string, unknown> }>(
        "GET",
        `/api/v2/subagents/${agentId}/conversations/${encodeURIComponent(key)}`,
      );
      return parseConversation(res.data);
    },

    /** Reset a conversation: its history is gone, the next message starts fresh. */
    delete: async (agent: AgentRef, key: string): Promise<void> => {
      const agentId = await this.#resolveAgentId(agent);
      await this.#request(
        "DELETE",
        `/api/v2/subagents/${agentId}/conversations/${encodeURIComponent(key)}`,
      );
    },
  };

  // --- Agent records: /api/v2/agents ---
  // `agents.list()` and `agents.get()` read /api/v2/subagents; these are the
  // Agents themselves.

  /** The Agents this key can see; `archived: true` lists the archived ones instead. */
  async listAgentRecords(options: { archived?: boolean } = {}): Promise<AgentRecord[]> {
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/agents", {
      query: options.archived ? { archived: "true" } : undefined,
    });
    return res.data.map(parseAgentRecord);
  }

  /**
   * Create an Agent; only the fields given are sent. A key over every Agent
   * may set any; a creator key makes Agents served by shared workers (else
   * 422). `workers` is `"shared"` or the account's own, `definitionOwner`
   * who owns the definition (`"code"` or `"norns"`).
   */
  async createAgent(
    options: { name?: string; slug?: string; workers?: string; definitionOwner?: string } = {},
  ): Promise<AgentRecord> {
    const body: Record<string, string> = {};
    if (options.name !== undefined) body.name = options.name;
    if (options.slug !== undefined) body.slug = options.slug;
    if (options.workers !== undefined) body.workers = options.workers;
    if (options.definitionOwner !== undefined) body.definition_owner = options.definitionOwner;
    const res = await this.#request<{ data: Raw }>("POST", "/api/v2/agents", { body });
    return parseAgentRecord(res.data);
  }

  /** An Agent by id or slug, with its subagents. */
  async getAgentRecord(agent: AgentRef): Promise<AgentRecordDetail> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/agents/${encodeURIComponent(String(agent))}`,
    );
    return {
      ...parseAgentRecord(res.data),
      subagents: ((res.data.subagents as Raw[]) ?? []).map(parseAgent),
    };
  }

  /**
   * Delete an Agent, or archive it (with its subagents, runs stay) if it
   * ever held a subagent. A subagent run under way refuses with 409 unless
   * `force: true`; the default Agent cannot be deleted (409). Needs a key
   * over every Agent: a creator key gets 403.
   */
  async deleteAgent(agent: AgentRef, options: { force?: boolean } = {}): Promise<void> {
    await this.#request("DELETE", `/api/v2/agents/${encodeURIComponent(String(agent))}`, {
      query: options.force ? { force: "true" } : undefined,
    });
  }

  /**
   * Restore an archived Agent and the subagents archived with it. Needs a
   * key over every Agent: a creator key gets 403.
   */
  async restoreAgent(agent: AgentRef): Promise<RestoredAgent> {
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/restore`,
    );
    return {
      ...parseAgentRecord(res.data),
      restored: (res.data.restored as string[]) ?? [],
      skipped: (res.data.skipped as string[]) ?? [],
    };
  }

  /**
   * An Agent's latest definition version. Throws `NotFoundError` when it
   * has none yet (nothing has pushed one).
   */
  async getAgentDefinition(agent: AgentRef): Promise<AgentDefinitionVersion> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/definition`,
    );
    return parseAgentDefinitionVersion(res.data);
  }

  /** An Agent's definition versions (without the definition itself). */
  async listAgentVersions(agent: AgentRef): Promise<AgentDefinitionVersion[]> {
    const res = await this.#request<{ data: Raw[] }>(
      "GET",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/versions`,
    );
    return res.data.map(parseAgentDefinitionVersion);
  }

  // --- End agent records ---

  // --- Tools ---

  /**
   * The tools a subagent in this account can call right now. `meta` says
   * how many workers are connected and whether an LLM worker is available,
   * which is what explains an empty list (worker tools exist only while
   * their worker is connected).
   *
   *     const { tools, meta } = await client.listTools();
   */
  async listTools(): Promise<ToolList> {
    const res = await this.#request<ToolListResponse>("GET", "/api/v2/tools");
    return { tools: (res.data ?? []).map(parseToolInfo), meta: res.meta ?? {} };
  }

  /**
   * Per-tool health over a window: calls, failures, latency, result size
   * and the tokens results add to context. `days` and `subagentId` are sent
   * only when given; `days` in the result is the window the server used.
   */
  async toolsHealth(options: ToolsHealthOptions = {}): Promise<ToolsHealth> {
    const query: Record<string, string | number> = {};
    if (options.days !== undefined) query.days = options.days;
    if (options.subagentId !== undefined) query.subagent_id = options.subagentId;
    const res = await this.#request<ToolsHealthResponse>("GET", "/api/v2/tools/health", { query });
    const meta = res.meta ?? {};
    return {
      tools: res.data ?? [],
      days: (meta.days as number | undefined) ?? null,
      meta,
    };
  }

  // --- Run webhooks: the server POSTs run events to your URL ---

  /**
   * Create a run webhook. `url` must be http(s). The server generates the
   * signing secret (you cannot choose one, so none is sent) and returns it
   * in this response only: store `secret` now, it is never shown again.
   */
  async createRunWebhook(url: string, options: CreateRunWebhookOptions = {}): Promise<RunWebhook> {
    const body: Record<string, unknown> = { url };
    if (options.events !== undefined) body.events = options.events;
    if (options.enabled !== undefined) body.enabled = options.enabled;
    if (options.agent !== undefined) body.agent = options.agent;
    const res = await this.#request<{ data: Raw }>("POST", "/api/v2/run_webhooks", { body });
    return parseRunWebhook(res.data);
  }

  /** The run webhooks this key can see (without secrets). */
  async listRunWebhooks(): Promise<RunWebhook[]> {
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/run_webhooks");
    return res.data.map(parseRunWebhook);
  }

  /** One run webhook, without its secret. */
  async getRunWebhook(id: number | string): Promise<RunWebhook> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/run_webhooks/${encodeURIComponent(String(id))}`,
    );
    return parseRunWebhook(res.data);
  }

  /**
   * Change a run webhook. Only `url`, `events` and `enabled` can change;
   * only the ones given are sent, so `enabled: false` disables it. The
   * secret and the Agent are fixed.
   */
  async updateRunWebhook(
    id: number | string,
    changes: UpdateRunWebhookOptions = {},
  ): Promise<RunWebhook> {
    const body: Record<string, unknown> = {};
    if (changes.url !== undefined) body.url = changes.url;
    if (changes.events !== undefined) body.events = changes.events;
    if (changes.enabled !== undefined) body.enabled = changes.enabled;
    const res = await this.#request<{ data: Raw }>(
      "PATCH",
      `/api/v2/run_webhooks/${encodeURIComponent(String(id))}`,
      { body },
    );
    return parseRunWebhook(res.data);
  }

  /** Delete a run webhook. */
  async deleteRunWebhook(id: number | string): Promise<void> {
    await this.#request("DELETE", `/api/v2/run_webhooks/${encodeURIComponent(String(id))}`);
  }

  /**
   * Deliver a sample `run.test` event to the webhook now and report what
   * happened: `delivered`, `rejected` (the receiver answered non-2xx, with
   * `httpStatus`) or `unreachable` (with `error`). The server answers the
   * last two with HTTP 502, but that body is the result of the test, so it
   * is returned, not thrown. A 502 without a result, 401, 404 and the rest
   * throw as usual.
   */
  async testRunWebhook(id: number | string): Promise<RunWebhookTestResult> {
    try {
      const res = await this.#request<{ data: Raw }>(
        "POST",
        `/api/v2/run_webhooks/${encodeURIComponent(String(id))}/test`,
      );
      return parseRunWebhookTest(res.data);
    } catch (err) {
      if (err instanceof NornsApiError && err.status === 502) {
        const data = (err.body as { data?: unknown } | null | undefined)?.data;
        if (data && typeof data === "object" && "status" in data) {
          return parseRunWebhookTest(data as Raw);
        }
      }
      throw err;
    }
  }

  // --- Internals ---

  async #resolveAgentId(agent: AgentRef): Promise<number> {
    return typeof agent === "number" ? agent : (await this.agents.get(agent)).id;
  }

  async #post(
    agentId: number,
    content: string,
    options: {
      conversationKey?: string;
      context?: Record<string, unknown>;
      gardId?: number;
      source?: string;
      originRunId?: number;
      inputPolicy?: InputPolicy;
      signal?: AbortSignal;
    },
  ): Promise<number> {
    const body: Record<string, unknown> = { content };
    if (options.conversationKey !== undefined) body.conversation_key = options.conversationKey;
    if (options.context !== undefined) body.context = options.context;
    if (options.gardId !== undefined) body.gard_id = options.gardId;
    if (options.source !== undefined) body.source = options.source;
    if (options.inputPolicy !== undefined) body.input_policy = options.inputPolicy;
    if (options.originRunId !== undefined) body.origin_run_id = options.originRunId;
    try {
      const res = await this.#request<{ run_id: number }>(
        "POST",
        `/api/v2/subagents/${agentId}/messages`,
        { body, signal: options.signal },
      );
      return res.run_id;
    } catch (err) {
      // The origin run is in another Agent: send without it.
      if (body.origin_run_id !== undefined && originRefused(err)) {
        delete body.origin_run_id;
        const res = await this.#request<{ run_id: number }>(
          "POST",
          `/api/v2/subagents/${agentId}/messages`,
          { body, signal: options.signal },
        );
        return res.run_id;
      }
      throw err;
    }
  }

  // Poll until the run stops progressing. "waiting" is not terminal, but
  // the agent is parked on a question and will not move until someone
  // answers, so it ends the wait too.
  async #waitForRun(runId: number, timeoutMs: number, signal?: AbortSignal): Promise<Run> {
    const deadline = Date.now() + timeoutMs;
    let interval = 500;
    while (Date.now() < deadline) {
      const run = await this.runs.get(runId);
      // A newer message took over (steer): wait for the run that answers.
      if (run.status === "superseded" && run.supersededByRunId !== null) {
        runId = run.supersededByRunId;
        continue;
      }
      if (WAIT_STOPS.has(run.status)) return run;
      await sleep(Math.min(interval, Math.max(deadline - Date.now(), 0)), signal);
      interval = Math.min(interval * 1.5, 3000);
    }
    throw new NornsTimeoutError(`Run ${runId} did not complete within ${timeoutMs}ms`);
  }

  async *#watch(
    agentId: number,
    runId: number,
    options: Pick<StreamOptions, "idleTimeoutMs" | "signal">,
  ): AsyncGenerator<StreamEvent, void, undefined> {
    const idle = options.idleTimeoutMs ?? 120_000;
    const queue = new AsyncQueue<StreamEvent>();
    const socket = new Socket(`${wsBase(this.url)}/socket`, {
      params: { token: this.#apiKey },
      ...(this.#transport
        ? { transport: this.#transport as SocketConnectOption["transport"] }
        : {}),
      ...this.#socketOptions,
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const touch = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(
        () => queue.fail(new NornsTimeoutError(`No event for ${idle}ms on run ${runId}`)),
        idle,
      );
    };
    const onAbort = () => queue.fail(options.signal?.reason ?? abortError());

    socket.onError((err) => queue.fail(new StreamClosedError(err)));
    socket.onClose((ev) => queue.fail(new StreamClosedError(ev)));

    const channel = socket.channel(`agent:${agentId}`, { run_id: runId });
    channel.onMessage = (event: string, payload: Record<string, unknown>) => {
      if (!event.startsWith("phx_") && !event.startsWith("chan_reply_") && event !== "heartbeat") {
        // The channel is per agent, so another run's events arrive here too.
        if (payload?.run_id === undefined || payload.run_id === runId) {
          queue.push({ type: event, data: payload } as StreamEvent);
          touch();
        }
      }
      return payload;
    };
    channel
      .join()
      .receive("error", (resp) =>
        queue.fail(new NornsError(`Could not join agent:${agentId}: ${JSON.stringify(resp)}`)),
      )
      .receive("timeout", () =>
        queue.fail(new NornsTimeoutError(`Joining agent:${agentId} timed out`)),
      );

    if (options.signal?.aborted) onAbort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    socket.connect();
    touch();

    try {
      for await (const event of queue) {
        yield event;
        if (TERMINAL_EVENTS.has(event.type)) return;
      }
    } finally {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      queue.close();
      socket.disconnect();
    }
  }

  async #request<T = unknown>(
    method: string,
    path: string,
    options: { body?: unknown; query?: Record<string, string | number>; signal?: AbortSignal } = {},
  ): Promise<T> {
    const url = new URL(this.url + path);
    for (const [k, v] of Object.entries(options.query ?? {})) url.searchParams.set(k, String(v));

    const headers: Record<string, string> = {
      authorization: `Bearer ${this.#apiKey}`,
      accept: "application/json",
    };
    if (options.body !== undefined) headers["content-type"] = "application/json";

    const res = await this.#fetch(url, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });

    const text = await res.text();
    const json = text === "" ? undefined : safeParse(text);
    if (!res.ok) {
      if (res.status === 404) throw new NotFoundError(`${method} ${path}`, json ?? text);
      throw new NornsApiError(res.status, json ?? text);
    }
    return json as T;
  }

  // --- Connectors and connections ---

  /** The connector kinds a connection can be made from. */
  async listConnectors(): Promise<Connector[]> {
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/connectors");
    return res.data.map(parseConnector);
  }

  /** Create a connection. Only the options given are sent; the server validates them. */
  async createConnection(options: CreateConnectionOptions): Promise<Connection> {
    const body: Raw = { name: options.name, connector: options.connector };
    if (options.config !== undefined) body.config = options.config;
    if (options.enabled !== undefined) body.enabled = options.enabled;
    if (options.hosted !== undefined) body.hosted = options.hosted;
    if (options.secrets !== undefined) body.secrets = options.secrets;
    if (options.agent !== undefined) body.agent = options.agent;
    const res = await this.#request<{ data: Raw }>("POST", "/api/v2/connections", { body });
    return parseConnection(res.data);
  }

  /** The connections this key can see. */
  async listConnections(): Promise<Connection[]> {
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/connections");
    return res.data.map(parseConnection);
  }

  /** One connection, with its bindings. */
  async getConnection(id: number | string): Promise<ConnectionDetail> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/connections/${encodeURIComponent(String(id))}`,
    );
    return {
      ...parseConnection(res.data),
      bindings: ((res.data.bindings as Raw[]) ?? []).map(parseConnectionBinding),
    };
  }

  /**
   * Change a connection. Only the options given are sent. `agent` is sent
   * whenever the key is present, even as `null`: `null` or `""` opens the
   * connection to any Agent; leaving it out changes nothing.
   */
  async updateConnection(
    id: number | string,
    options: UpdateConnectionOptions,
  ): Promise<Connection> {
    const body: Raw = {};
    if (options.name !== undefined) body.name = options.name;
    if (options.config !== undefined) body.config = options.config;
    if (options.enabled !== undefined) body.enabled = options.enabled;
    if (options.hosted !== undefined) body.hosted = options.hosted;
    if (options.secrets !== undefined) body.secrets = options.secrets;
    if ("agent" in options) body.agent = options.agent;
    const res = await this.#request<{ data: Raw }>(
      "PATCH",
      `/api/v2/connections/${encodeURIComponent(String(id))}`,
      { body },
    );
    return parseConnection(res.data);
  }

  /** Delete a connection. */
  async deleteConnection(id: number | string): Promise<void> {
    await this.#request("DELETE", `/api/v2/connections/${encodeURIComponent(String(id))}`);
  }

  /** Recent messages through a connection. The server defaults `limit` to 50 and clamps it to 1..200. */
  async listConnectionMessages(
    id: number | string,
    options: { limit?: number } = {},
  ): Promise<ConnectionMessage[]> {
    const res = await this.#request<{ data: Raw[] }>(
      "GET",
      `/api/v2/connections/${encodeURIComponent(String(id))}/messages`,
      { query: options.limit !== undefined ? { limit: options.limit } : undefined },
    );
    return res.data.map(parseConnectionMessage);
  }

  /**
   * Route a connection's messages to a subagent. An unknown `subagent` is a
   * 422 (`NornsApiError`).
   */
  async createConnectionRoute(
    id: number | string,
    options: CreateConnectionRouteOptions,
  ): Promise<ConnectionRoute> {
    const body: Raw = { subagent: options.subagent };
    if (options.agent !== undefined) body.agent = options.agent;
    if (options.match !== undefined) body.match = cleanRouteMatch(options.match);
    if (options.conversation !== undefined) body.conversation = options.conversation;
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/connections/${encodeURIComponent(String(id))}/routes`,
      { body },
    );
    return parseConnectionRoute(res.data);
  }

  /** Delete a route from a connection. */
  async deleteConnectionRoute(id: number | string, routeId: number | string): Promise<void> {
    await this.#request(
      "DELETE",
      `/api/v2/connections/${encodeURIComponent(String(id))}/routes/${encodeURIComponent(String(routeId))}`,
    );
  }

  // --- End connectors and connections ---

  // --- OAuth providers, grants and credentials ---

  /**
   * Register an OAuth app. Only the options given are sent; the server
   * validates them. `clientSecret` is write-only: responses carry only
   * `clientSecretSet`.
   */
  async createOAuthProvider(options: CreateOAuthProviderOptions = {}): Promise<OAuthProvider> {
    const body: Raw = {};
    if (options.name !== undefined) body.name = options.name;
    if (options.preset !== undefined) body.preset = options.preset;
    if (options.authorizeUrl !== undefined) body.authorize_url = options.authorizeUrl;
    if (options.tokenUrl !== undefined) body.token_url = options.tokenUrl;
    if (options.userinfoUrl !== undefined) body.userinfo_url = options.userinfoUrl;
    if (options.clientId !== undefined) body.client_id = options.clientId;
    if (options.clientSecret !== undefined) body.client_secret = options.clientSecret;
    if (options.scopes !== undefined) body.scopes = options.scopes;
    if (options.authParams !== undefined) body.auth_params = options.authParams;
    if (options.agent !== undefined) body.agent = options.agent;
    const res = await this.#request<{ data: Raw }>("POST", "/api/v2/oauth/providers", { body });
    return parseOAuthProvider(res.data);
  }

  /** The OAuth apps this key can see. The server takes no filters. */
  async listOAuthProviders(): Promise<OAuthProvider[]> {
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/oauth/providers");
    return res.data.map(parseOAuthProvider);
  }

  /** One OAuth app. The secret is never returned, only `clientSecretSet`. */
  async getOAuthProvider(id: number | string): Promise<OAuthProvider> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/oauth/providers/${encodeURIComponent(String(id))}`,
    );
    return parseOAuthProvider(res.data);
  }

  /**
   * Change an OAuth app. Only the options given are sent. `userinfoUrl` is
   * sent whenever the key is present, even as `null`, which clears it (a
   * preset's own value is filled in again); leaving it out changes nothing.
   * The preset and the agent cannot be changed.
   */
  async updateOAuthProvider(
    id: number | string,
    options: UpdateOAuthProviderOptions,
  ): Promise<OAuthProvider> {
    const body: Raw = {};
    if (options.name !== undefined) body.name = options.name;
    if (options.authorizeUrl !== undefined) body.authorize_url = options.authorizeUrl;
    if (options.tokenUrl !== undefined) body.token_url = options.tokenUrl;
    if ("userinfoUrl" in options) body.userinfo_url = options.userinfoUrl;
    if (options.clientId !== undefined) body.client_id = options.clientId;
    if (options.clientSecret !== undefined) body.client_secret = options.clientSecret;
    if (options.scopes !== undefined) body.scopes = options.scopes;
    if (options.authParams !== undefined) body.auth_params = options.authParams;
    const res = await this.#request<{ data: Raw }>(
      "PATCH",
      `/api/v2/oauth/providers/${encodeURIComponent(String(id))}`,
      { body },
    );
    return parseOAuthProvider(res.data);
  }

  /** Delete an OAuth app. */
  async deleteOAuthProvider(id: number | string): Promise<void> {
    await this.#request("DELETE", `/api/v2/oauth/providers/${encodeURIComponent(String(id))}`);
  }

  /** The grants people made with this key's OAuth apps. The server takes no filters. */
  async listOAuthGrants(): Promise<OAuthGrant[]> {
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/oauth/grants");
    return res.data.map(parseOAuthGrant);
  }

  /** Revoke a grant. */
  async deleteOAuthGrant(id: number | string): Promise<void> {
    await this.#request("DELETE", `/api/v2/oauth/grants/${encodeURIComponent(String(id))}`);
  }

  /**
   * Create a credential: a secret tools use through the gateway without
   * seeing it. Only the options given are sent; the server validates them.
   * `secret` is write-only: responses carry only `secretSet`.
   */
  async createCredential(options: CreateCredentialOptions): Promise<Credential> {
    const body: Raw = { name: options.name };
    if (options.hosts !== undefined) body.hosts = options.hosts;
    if (options.oauthProvider !== undefined) body.oauth_provider = options.oauthProvider;
    if (options.kind !== undefined) body.kind = options.kind;
    if (options.appId !== undefined) body.app_id = options.appId;
    if (options.secret !== undefined) body.secret = options.secret;
    if (options.agent !== undefined) body.agent = options.agent;
    const res = await this.#request<{ data: Raw }>("POST", "/api/v2/credentials", { body });
    return parseCredential(res.data);
  }

  /** The credentials this key can see, without their secrets. The server takes no filters. */
  async listCredentials(): Promise<Credential[]> {
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/credentials");
    return res.data.map(parseCredential);
  }

  /** One credential. The secret is never returned, only `secretSet`. */
  async getCredential(id: number | string): Promise<Credential> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/credentials/${encodeURIComponent(String(id))}`,
    );
    return parseCredential(res.data);
  }

  /**
   * Change a credential's `hosts` or `appId`, or rotate its `secret`. Only
   * the options given are sent. Nothing can be cleared: the server keeps the
   * stored `appId` when it is null or empty, and `hosts` must stay non-empty.
   */
  async updateCredential(
    id: number | string,
    options: UpdateCredentialOptions,
  ): Promise<Credential> {
    const body: Raw = {};
    if (options.hosts !== undefined) body.hosts = options.hosts;
    if (options.appId !== undefined) body.app_id = options.appId;
    if (options.secret !== undefined) body.secret = options.secret;
    const res = await this.#request<{ data: Raw }>(
      "PATCH",
      `/api/v2/credentials/${encodeURIComponent(String(id))}`,
      { body },
    );
    return parseCredential(res.data);
  }

  /** Delete a credential; every stand-in for it stops working. */
  async deleteCredential(id: number | string): Promise<void> {
    await this.#request("DELETE", `/api/v2/credentials/${encodeURIComponent(String(id))}`);
  }

  // --- End OAuth providers, grants and credentials ---

  // --- Triggers, events and hooks ---

  /**
   * Create a trigger: it starts a run of a subagent on a schedule, when an
   * event arrives, or once. Only the options given are sent; the server
   * validates them against the `kind` (a 422 is a `NornsApiError`).
   */
  async createTrigger(options: CreateTriggerOptions): Promise<Trigger> {
    const body: Raw = {
      subagent_id: options.subagentId,
      name: options.name,
      message: options.message,
    };
    if (options.kind !== undefined) body.kind = options.kind;
    if (options.cron !== undefined) body.cron = options.cron;
    if (options.timezone !== undefined) body.timezone = options.timezone;
    if (options.event !== undefined) body.event = options.event;
    if (options.eventFilter !== undefined) body.event_filter = options.eventFilter;
    if (options.conversationKey !== undefined) body.conversation_key = options.conversationKey;
    if (options.enabled !== undefined) body.enabled = options.enabled;
    if (options.fireAt !== undefined) body.fire_at = options.fireAt;
    if (options.postTo !== undefined) body.post_to = options.postTo;
    const res = await this.#request<{ data: Raw }>("POST", "/api/v2/triggers", { body });
    return parseTrigger(res.data);
  }

  /** The triggers this key can see; `subagentId` lists one subagent's. */
  async listTriggers(options: ListTriggersOptions = {}): Promise<Trigger[]> {
    const query: Record<string, string | number> = {};
    if (options.subagentId !== undefined) query.subagent_id = options.subagentId;
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/triggers", { query });
    return res.data.map(parseTrigger);
  }

  /** One trigger. */
  async getTrigger(id: number | string): Promise<Trigger> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/triggers/${encodeURIComponent(String(id))}`,
    );
    return parseTrigger(res.data);
  }

  /**
   * Change a trigger. Only the options given are sent, so `enabled: false`
   * disables it. `cron`, `event`, `conversationKey`, `fireAt` and `postTo`
   * are sent whenever the key is present, even as `null`, which clears them;
   * leaving one out keeps it. The server validates the whole trigger on every
   * update, so the fields the `kind` needs must be set (a 422 is a
   * `NornsApiError`). The subagent cannot change.
   */
  async updateTrigger(id: number | string, options: UpdateTriggerOptions): Promise<Trigger> {
    const body: Raw = {};
    if (options.name !== undefined) body.name = options.name;
    if (options.kind !== undefined) body.kind = options.kind;
    if ("cron" in options) body.cron = options.cron;
    if (options.timezone !== undefined) body.timezone = options.timezone;
    if ("event" in options) body.event = options.event;
    if (options.eventFilter !== undefined) body.event_filter = options.eventFilter;
    if (options.message !== undefined) body.message = options.message;
    if ("conversationKey" in options) body.conversation_key = options.conversationKey;
    if (options.enabled !== undefined) body.enabled = options.enabled;
    if ("fireAt" in options) body.fire_at = options.fireAt;
    if ("postTo" in options) body.post_to = options.postTo;
    const res = await this.#request<{ data: Raw }>(
      "PATCH",
      `/api/v2/triggers/${encodeURIComponent(String(id))}`,
      { body },
    );
    return parseTrigger(res.data);
  }

  /** Delete a trigger. */
  async deleteTrigger(id: number | string): Promise<void> {
    await this.#request("DELETE", `/api/v2/triggers/${encodeURIComponent(String(id))}`);
  }

  /**
   * Fire a trigger now, outside its schedule. Returns the server's whole
   * answer (`{ status, runId }`, not under `data`). It does not use up the
   * next scheduled firing. A busy agent is a 409 `NornsApiError`.
   */
  async fireTrigger(id: number | string): Promise<FireTriggerResult> {
    const res = await this.#request<Raw>(
      "POST",
      `/api/v2/triggers/${encodeURIComponent(String(id))}/fire`,
    );
    return { ...res, status: res.status as string, runId: res.run_id as number };
  }

  /**
   * Deliver an event to the account's event triggers. Returns the server's
   * whole answer (not under `data`): `fired` started a run, `skipped` matched
   * but did not (a busy conversation, most often). An event nobody subscribed
   * to is accepted with both lists empty. `event` is a lowercase name
   * (`[a-z0-9][a-z0-9_.:-]{0,99}`); `payload` must be an object and is sent
   * only when given. A malformed name or payload is a 422 `NornsApiError`.
   */
  async sendEvent(event: string, payload?: Record<string, unknown>): Promise<SendEventResult> {
    const body: Raw = { event };
    if (payload !== undefined) body.payload = payload;
    const res = await this.#request<Raw>("POST", "/api/v2/events", { body });
    return {
      ...res,
      status: res.status as string,
      event: res.event as string,
      fired: (res.fired as unknown[]) ?? [],
      skipped: (res.skipped as unknown[]) ?? [],
    };
  }

  /**
   * Create an inbound hook: an outside service POSTs to its URL and the
   * server starts a run. Only the options given are sent. The server
   * generates the `token` (it comes back, with `path`); there is no way to
   * choose one. `signingSecret` is write-only.
   */
  async createHook(options: CreateHookOptions): Promise<Hook> {
    const body: Raw = { subagent_id: options.subagentId, name: options.name };
    if (options.messagePath !== undefined) body.message_path = options.messagePath;
    if (options.conversationKeyPath !== undefined)
      body.conversation_key_path = options.conversationKeyPath;
    if (options.signatureType !== undefined) body.signature_type = options.signatureType;
    if (options.signingSecret !== undefined) body.signing_secret = options.signingSecret;
    if (options.enabled !== undefined) body.enabled = options.enabled;
    const res = await this.#request<{ data: Raw }>("POST", "/api/v2/hooks", { body });
    return parseHook(res.data);
  }

  /** The hooks this key can see. The server takes no filters. */
  async listHooks(): Promise<Hook[]> {
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/hooks");
    return res.data.map(parseHook);
  }

  /** One hook, with its `token` and `path` (never the signing secret). */
  async getHook(id: number | string): Promise<Hook> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/hooks/${encodeURIComponent(String(id))}`,
    );
    return parseHook(res.data);
  }

  /**
   * Change a hook. Only the options given are sent, so `enabled: false`
   * disables it. `messagePath` and `conversationKeyPath` are sent whenever
   * the key is present, even as `null`, which clears them. The subagent and
   * the token are fixed.
   */
  async updateHook(id: number | string, options: UpdateHookOptions): Promise<Hook> {
    const body: Raw = {};
    if (options.name !== undefined) body.name = options.name;
    if ("messagePath" in options) body.message_path = options.messagePath;
    if ("conversationKeyPath" in options) body.conversation_key_path = options.conversationKeyPath;
    if (options.signatureType !== undefined) body.signature_type = options.signatureType;
    if (options.signingSecret !== undefined) body.signing_secret = options.signingSecret;
    if (options.enabled !== undefined) body.enabled = options.enabled;
    const res = await this.#request<{ data: Raw }>(
      "PATCH",
      `/api/v2/hooks/${encodeURIComponent(String(id))}`,
      { body },
    );
    return parseHook(res.data);
  }

  /** Delete a hook; its URL stops working. */
  async deleteHook(id: number | string): Promise<void> {
    await this.#request("DELETE", `/api/v2/hooks/${encodeURIComponent(String(id))}`);
  }

  // --- End triggers, events and hooks ---

  // --- Sessions, keys and workers ---

  /**
   * The sessions this key can see, newest-updated first (no paging). Only
   * the options given are sent. `limit` defaults to 100 on the server and is
   * capped at 500. `archived: true` lists only the archived sessions (the
   * default lists only the others). `subagents: false` leaves out
   * sub-subagent (child) conversations; the server includes them by default.
   */
  async listSessions(options: ListSessionsOptions = {}): Promise<Session[]> {
    const query: Record<string, string | number> = {};
    if (options.limit !== undefined) query.limit = options.limit;
    if (options.archived !== undefined) query.archived = String(options.archived);
    if (options.subagents !== undefined) query.subagents = String(options.subagents);
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/sessions", { query });
    return res.data.map(parseSession);
  }

  /**
   * One session, with its `messages` and `runs` (`{ id, status }` each). An
   * archived session can still be read by id. A session that is unknown or
   * out of this key's scope is a 404 `NornsApiError`.
   */
  async getSession(id: number | string): Promise<Session> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/sessions/${encodeURIComponent(String(id))}`,
    );
    return parseSession(res.data);
  }

  /**
   * Rename a session and return it (without its messages). The title is the
   * only field, so it is sent whenever the key is present; the server trims
   * it and cuts it to 200 characters. An empty or blank title, or `null`,
   * clears it. Leaving `title` out sends an empty body, which also clears it.
   */
  async updateSession(id: number | string, options: UpdateSessionOptions): Promise<Session> {
    const body: Raw = {};
    if ("title" in options) body.title = options.title;
    const res = await this.#request<{ data: Raw }>(
      "PATCH",
      `/api/v2/sessions/${encodeURIComponent(String(id))}`,
      { body },
    );
    return parseSession(res.data);
  }

  /**
   * Archive a session; it is not deleted. Its messages, runs and events stay,
   * it leaves the list and its live process stops. `restoreSession()` undoes
   * it. While the session's latest run is active (pending, running or
   * waiting) the server refuses with a 409 `NornsApiError`; `force: true`
   * (sent as the query `force=true`) archives it anyway. `force` is sent
   * only when given.
   */
  async deleteSession(id: number | string, options: DeleteSessionOptions = {}): Promise<void> {
    const query: Record<string, string> = {};
    if (options.force !== undefined) query.force = String(options.force);
    await this.#request("DELETE", `/api/v2/sessions/${encodeURIComponent(String(id))}`, {
      query,
    });
  }

  /** Bring an archived session back and return it (`archivedAt` is null again). */
  async restoreSession(id: number | string): Promise<Session> {
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/sessions/${encodeURIComponent(String(id))}/restore`,
    );
    return parseSession(res.data);
  }

  /**
   * Create an API key. Account-wide admin: only a key over every agent may
   * call it, any other key (a creator key included) gets a 403
   * `NornsApiError`.
   *
   * The `token` on the returned key is returned ONCE, here. The server keeps
   * only its hash and `listKeys()` never shows it, so save it now. `name` is
   * 1 to 100 characters and unique in the account; a duplicate name or other
   * validation error is a 422 `NornsApiError`.
   */
  async createKey(options: CreateKeyOptions): Promise<CreatedApiKey> {
    const body: Raw = { name: options.name, scope: serializeKeyScope(options.scope) };
    const res = await this.#request<{ data: Raw }>("POST", "/api/v2/keys", { body });
    return { ...parseApiKey(res.data), token: res.data.token as string };
  }

  /**
   * The account's keys (tokens are never included). Account-wide admin: a
   * key that is not over every agent gets a 403 `NornsApiError`.
   */
  async listKeys(): Promise<ApiKey[]> {
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/keys");
    return res.data.map(parseApiKey);
  }

  /**
   * Revoke a key by name (keys are addressed by name, not id). Its next
   * request is a 401, and a worker connected on a revoked worker key is
   * disconnected. An unknown name is a 404 `NornsApiError`; a key that is
   * not over every agent gets a 403.
   */
  async deleteKey(name: string): Promise<void> {
    await this.#request("DELETE", `/api/v2/keys/${encodeURIComponent(name)}`);
  }

  /**
   * The workers currently connected to the account. Serverless workers are
   * not listed (this is not a registry of declared or sleeping ones).
   * Account-wide admin: a key that is not over every agent gets a 403
   * `NornsApiError`.
   */
  async listWorkers(): Promise<ConnectedWorker[]> {
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/workers");
    return res.data.map(parseWorker);
  }

  // --- End sessions, keys and workers ---

  // --- Serverless workers and stand-ins ---

  /**
   * Declare a serverless worker and return it. Norns wakes it with a signed
   * request to `wakeUrl` when work arrives. Only the options given are sent.
   * Account-wide admin: only a key over every agent may call it, any other
   * key gets a 403 `NornsApiError`.
   *
   * `workerId` is unique in the account and `wakeUrl` is the http(s) URL
   * Norns calls. `capabilities` is a non-empty subset of `"llm"` and
   * `"tools"` (server default `["tools"]`); `enabled` defaults to true;
   * `agents` is `"all"` or a non-empty list of agent ids or slugs (server
   * default: the account's default agent). A taken `workerId` or other
   * validation error is a 422 `NornsApiError`.
   *
   * The returned `secret` is generated by the server (there is no way to
   * choose one) and verifies the HMAC signature on wake requests. It appears
   * ONLY in this create response: `getServerlessWorker()` and the rest never
   * return it and it cannot be rotated, so store it now.
   */
  async createServerlessWorker(options: CreateServerlessWorkerOptions): Promise<ServerlessWorker> {
    const body: Raw = { worker_id: options.workerId, wake_url: options.wakeUrl };
    if (options.tools !== undefined) body.tools = options.tools.map(serializeServerlessTool);
    if (options.capabilities !== undefined) body.capabilities = options.capabilities;
    if (options.enabled !== undefined) body.enabled = options.enabled;
    if (options.agents !== undefined) body.agents = options.agents;
    const res = await this.#request<{ data: Raw }>("POST", "/api/v2/serverless_workers", {
      body,
    });
    return parseServerlessWorker(res.data);
  }

  /**
   * The account's serverless workers, each with its live `awake` and
   * `lastWokenAt`. Never includes the `secret`. `listWorkers()` leaves
   * serverless workers out, so they are listed only here. Needs a key over
   * every agent, else a 403 `NornsApiError`.
   */
  async listServerlessWorkers(): Promise<ServerlessWorker[]> {
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/serverless_workers");
    return res.data.map(parseServerlessWorker);
  }

  /**
   * One serverless worker, without its `secret`. `id` is the numeric `id`
   * field, not `workerId`; an unknown one is a 404 `NornsApiError`. Needs a
   * key over every agent, else a 403.
   */
  async getServerlessWorker(id: number | string): Promise<ServerlessWorker> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/serverless_workers/${encodeURIComponent(String(id))}`,
    );
    return parseServerlessWorker(res.data);
  }

  /**
   * Change a serverless worker and return it, without its `secret`. Only the
   * options given are sent (PATCH); they mean what they do in
   * `createServerlessWorker()`. The secret cannot be changed. `enabled: false`
   * withdraws the worker from the registry. `id` is the numeric `id`, not
   * `workerId`. An unknown id is a 404 and a validation error a 422
   * `NornsApiError`. Needs a key over every agent, else a 403.
   */
  async updateServerlessWorker(
    id: number | string,
    options: UpdateServerlessWorkerOptions,
  ): Promise<ServerlessWorker> {
    const body: Raw = {};
    if (options.workerId !== undefined) body.worker_id = options.workerId;
    if (options.wakeUrl !== undefined) body.wake_url = options.wakeUrl;
    if (options.tools !== undefined) body.tools = options.tools.map(serializeServerlessTool);
    if (options.capabilities !== undefined) body.capabilities = options.capabilities;
    if (options.enabled !== undefined) body.enabled = options.enabled;
    if (options.agents !== undefined) body.agents = options.agents;
    const res = await this.#request<{ data: Raw }>(
      "PATCH",
      `/api/v2/serverless_workers/${encodeURIComponent(String(id))}`,
      { body },
    );
    return parseServerlessWorker(res.data);
  }

  /**
   * Delete a serverless worker (204). `id` is the numeric `id`; an unknown
   * one is a 404 `NornsApiError`. Needs a key over every agent, else a 403.
   */
  async deleteServerlessWorker(id: number | string): Promise<void> {
    await this.#request("DELETE", `/api/v2/serverless_workers/${encodeURIComponent(String(id))}`);
  }

  /**
   * Ask Norns to wake a serverless worker now. The server sends the signed
   * wake asynchronously and answers 202, so `status: "waking"` only means
   * the wake was queued, not that the worker has connected; it should appear
   * in `listWorkers()` shortly after. An unknown id is a 404 `NornsApiError`.
   * Needs a key over every agent, else a 403.
   */
  async wakeServerlessWorker(id: number | string): Promise<WakeServerlessWorkerResult> {
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/serverless_workers/${encodeURIComponent(String(id))}/wake`,
    );
    return { workerId: res.data.worker_id as string, status: res.data.status as string };
  }

  /**
   * Stand-ins for work an Agent does outside any run: an owner's Send on a
   * card, a mail watch. Each name in `credentials` must be named by one of
   * the Agent's live subagents; `person` (default: the first `person:` owner
   * of such a subagent) must own it, otherwise a 422 `NornsApiError`. `agent`
   * is an id or slug. A stand-in lasts about five minutes (`expiresIn`), so
   * ask again for each piece of work. Secrets are never echoed back: a
   * stand-in is a token to send through the gateway, not the credential.
   */
  async standIns(
    agent: number | string,
    credentials: string[],
    options: StandInsOptions = {},
  ): Promise<StandIns> {
    const body: Raw = { agent, credentials: [...credentials] };
    if (options.person) body.person = options.person;
    const res = await this.#request<{ data: Raw }>("POST", "/api/v2/credentials/stand-ins", {
      body,
    });
    return {
      person: res.data.person as string,
      standIns: res.data.stand_ins as Record<string, string>,
      agentId: res.data.agent_id as number,
      expiresIn: res.data.expires_in as number,
    };
  }

  // --- End serverless workers and stand-ins ---

  // --- List events ---

  /**
   * The account's latest events, newest first, each with its deliveries. Only
   * the options given are sent: `event` keeps one event name, `limit` defaults
   * to 50 on the server and is clamped to 1..200. A key scoped to some
   * agents sees the events they published and the deliveries to their
   * triggers.
   */
  async listEvents(options: ListEventsOptions = {}): Promise<EventRecord[]> {
    const query: Record<string, string | number> = {};
    if (options.event !== undefined) query.event = options.event;
    if (options.limit !== undefined) query.limit = options.limit;
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/events", { query });
    return res.data.map(parseEventRecord);
  }

  // --- End list events ---

  // --- Run groups ---

  /**
   * An agent's run groups. `status` is sent only when given. The groups come
   * without their run counts and spend; `getRunGroup()` has those.
   */
  async listRunGroups(agent: AgentRef, options: ListRunGroupsOptions = {}): Promise<RunGroup[]> {
    const query: Record<string, string> = {};
    if (options.status !== undefined) query.status = options.status;
    const res = await this.#request<{ data: Raw[] }>(
      "GET",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/groups`,
      { query },
    );
    return res.data.map(parseRunGroup);
  }

  /**
   * Create a run group. Only the options given are sent. A name over 200
   * characters or a `budgetUsd` that is not above 0 is a 422 `NornsApiError`.
   */
  async createRunGroup(
    agent: AgentRef,
    options: CreateRunGroupOptions = {},
  ): Promise<RunGroupDetail> {
    const body: Raw = {};
    if (options.name !== undefined) body.name = options.name;
    if (options.budgetUsd !== undefined) body.budget_usd = options.budgetUsd;
    if (options.metadata !== undefined) body.metadata = options.metadata;
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/groups`,
      { body },
    );
    return parseRunGroupDetail(res.data);
  }

  /** One run group in full: run counts per status and the spend. */
  async getRunGroup(agent: AgentRef, group: AgentRef): Promise<RunGroupDetail> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/groups/${encodeURIComponent(String(group))}`,
    );
    return parseRunGroupDetail(res.data);
  }

  /**
   * Change a run group. `name`, `budgetUsd` and `metadata` are sent whenever
   * the key is present, even as `null`: `budgetUsd: null` removes the cap and
   * `name: null` clears the name. Leaving one out keeps it. Raising the budget
   * of an `over_budget` group above its spend reopens it.
   */
  async updateRunGroup(
    agent: AgentRef,
    group: AgentRef,
    options: UpdateRunGroupOptions,
  ): Promise<RunGroupDetail> {
    const body: Raw = {};
    if ("name" in options) body.name = options.name;
    if ("budgetUsd" in options) body.budget_usd = options.budgetUsd;
    if ("metadata" in options) body.metadata = options.metadata;
    const res = await this.#request<{ data: Raw }>(
      "PATCH",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/groups/${encodeURIComponent(String(group))}`,
      { body },
    );
    return parseRunGroupDetail(res.data);
  }

  /**
   * The runs of a group. `status` and `limit` are sent only when given;
   * `limit` defaults to 100 on the server and is clamped to 1..500.
   */
  async listRunGroupRuns(
    agent: AgentRef,
    group: AgentRef,
    options: ListRunGroupRunsOptions = {},
  ): Promise<Run[]> {
    const query: Record<string, string | number> = {};
    if (options.status !== undefined) query.status = options.status;
    if (options.limit !== undefined) query.limit = options.limit;
    const res = await this.#request<{ data: Raw[] }>(
      "GET",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/groups/${encodeURIComponent(String(group))}/runs`,
      { query },
    );
    return res.data.map(parseRun);
  }

  /** Close a run group. A group that is not open comes back unchanged. */
  async closeRunGroup(agent: AgentRef, group: AgentRef): Promise<RunGroupDetail> {
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/groups/${encodeURIComponent(String(group))}/close`,
    );
    return parseRunGroupDetail(res.data);
  }

  /** Cancel a run group: its status becomes `"cancelled"`. */
  async cancelRunGroup(agent: AgentRef, group: AgentRef): Promise<RunGroupDetail> {
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/agents/${encodeURIComponent(String(agent))}/groups/${encodeURIComponent(String(group))}/cancel`,
    );
    return parseRunGroupDetail(res.data);
  }

  // --- End run groups ---

  // --- Creator keys and key rotation ---

  /**
   * Mint a creator key: a key that may create agents and then reaches only
   * the agents it created (scope `{kind: "api", agents: "created"}`). Only a
   * key with `mints_creator_keys` may call it; any other key gets a 403
   * `NornsApiError`.
   *
   * The `token` on the returned key is returned ONCE, here (and by
   * `rotateCreatorKey()`). The server keeps only its hash and
   * `listCreatorKeys()` never shows it, so save it now.
   */
  async createCreatorKey(name: string): Promise<CreatedApiKey> {
    const res = await this.#request<{ data: Raw }>("POST", "/api/v2/creator_keys", {
      body: { name },
    });
    return { ...parseApiKey(res.data), token: res.data.token as string };
  }

  /**
   * The creator keys the calling key minted (tokens are never included).
   * Needs `mints_creator_keys`, else a 403 `NornsApiError`.
   */
  async listCreatorKeys(): Promise<ApiKey[]> {
    const res = await this.#request<{ data: Raw[] }>("GET", "/api/v2/creator_keys");
    return res.data.map(parseApiKey);
  }

  /**
   * Revoke a creator key by name. Needs `mints_creator_keys`, else a 403
   * `NornsApiError`; a creator key the caller did not mint is a 404.
   */
  async deleteCreatorKey(name: string): Promise<void> {
    await this.#request("DELETE", `/api/v2/creator_keys/${encodeURIComponent(name)}`);
  }

  /**
   * One creator key the calling key minted, by name, with its spend caps and
   * what its Agents have spent (`spend`, keyed by window). Needs
   * `mints_creator_keys`, else a 403 `NornsApiError`; a creator key the caller
   * did not mint is a 404.
   */
  async getCreatorKey(name: string): Promise<ApiKeyWithSpend> {
    const res = await this.#request<{ data: Raw }>(
      "GET",
      `/api/v2/creator_keys/${encodeURIComponent(name)}`,
    );
    return parseApiKeyWithSpend(res.data);
  }

  /**
   * Change a creator key's spend caps, by name. A `null` cap is sent as
   * `null` and removes it; a cap left out is unchanged. `spendCaps` is
   * required (else a 422), as is `dailyUsd` within the minting key's
   * `minted_daily_cap_usd`. Needs `mints_creator_keys`, else a 403
   * `NornsApiError`; a creator key the caller did not mint is a 404.
   */
  async updateCreatorKey(name: string, options: UpdateCreatorKeyOptions): Promise<ApiKeyWithSpend> {
    const caps: Raw = {};
    if ("hourlyUsd" in options.spendCaps) caps.hourly_usd = options.spendCaps.hourlyUsd;
    if ("dailyUsd" in options.spendCaps) caps.daily_usd = options.spendCaps.dailyUsd;
    const res = await this.#request<{ data: Raw }>(
      "PATCH",
      `/api/v2/creator_keys/${encodeURIComponent(name)}`,
      { body: { spend_caps: caps } },
    );
    return parseApiKeyWithSpend(res.data);
  }

  /**
   * Issue a new token for a creator key, by name; the old token stops
   * working. The new `token` is returned ONCE, here. Needs
   * `mints_creator_keys`, else a 403 `NornsApiError`; a creator key the
   * caller did not mint is a 404.
   */
  async rotateCreatorKey(name: string): Promise<CreatedApiKey> {
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/creator_keys/${encodeURIComponent(name)}/rotate`,
    );
    return { ...parseApiKey(res.data), token: res.data.token as string };
  }

  /**
   * Issue a new token for an API key, by name; the old token stops working.
   * The new `token` is returned ONCE, here. Account-wide admin: only a key
   * over every agent may call it, any other key gets a 403 `NornsApiError`;
   * an unknown name is a 404.
   */
  async rotateKey(name: string): Promise<CreatedApiKey> {
    const res = await this.#request<{ data: Raw }>(
      "POST",
      `/api/v2/keys/${encodeURIComponent(name)}/rotate`,
    );
    return { ...parseApiKey(res.data), token: res.data.token as string };
  }

  // --- End creator keys ---
}

// --- Helpers ---

export function resolveUrl(url: string | undefined): string {
  const value = url ?? process.env.NORNS_URL;
  if (!value) throw new NornsError("Norns URL missing: pass `url` or set NORNS_URL");
  return value.replace(/\/+$/, "");
}

export function resolveApiKey(apiKey: string | undefined): string {
  const value = apiKey ?? process.env.NORNS_API_KEY;
  if (!value) throw new NornsError("Norns API key missing: pass `apiKey` or set NORNS_API_KEY");
  return value;
}

/**
 * A key issued by `POST /api/v2/keys` with a worker scope (`nrnw_...`).
 * It opens the worker socket and nothing else, so a worker holding one must
 * not try the REST API.
 */
export function isScopedKey(apiKey: string): boolean {
  return apiKey.startsWith("nrnw_");
}

export function wsBase(url: string): string {
  return url.replace(/^http:\/\//, "ws://").replace(/^https:\/\//, "wss://");
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function abortError(): Error {
  return new DOMException("The operation was aborted", "AbortError");
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? abortError());
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal?.reason ?? abortError());
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// --- Parsers: wire snake_case → camelCase ---

type Raw = Record<string, unknown>;

interface ToolListResponse {
  data: Raw[];
  meta?: Raw;
}

interface ToolsHealthResponse {
  data: ToolHealth[];
  meta?: Raw;
}

interface ForkRunResponse {
  run_id: number;
  subagent_id: number;
  data: Raw;
}

function parseWaitingFor(data: unknown): WaitingFor | null {
  if (!data || typeof data !== "object") return null;
  const w = data as Raw;
  return {
    question: String(w.question ?? ""),
    toolCallId: String(w.tool_call_id ?? ""),
    askedAt: typeof w.asked_at === "string" ? w.asked_at : undefined,
  };
}

export function parseRun(r: Raw): Run {
  return {
    id: r.id as number,
    agentId: r.subagent_id as number,
    conversationId: (r.conversation_id as number | null) ?? null,
    parentRunId: (r.parent_run_id as number | null) ?? null,
    originRunId: (r.origin_run_id as number | null) ?? null,
    supersededByRunId: (r.superseded_by_run_id as number | null) ?? null,
    origin: (r.origin as Raw) ?? {},
    caller: (r.caller as Raw) ?? {},
    outcomes: ((r.outcomes as Raw[]) ?? []).map(parseOutcome),
    gardId: (r.gard_id as number | null) ?? null,
    status: r.status as RunStatus,
    triggerType: (r.trigger_type as string) ?? "message",
    input: (r.input as Raw) ?? {},
    output: (r.output as string | null) ?? null,
    waitingFor: parseWaitingFor(r.waiting_for),
    failureMetadata: (r.failure_metadata as Raw) ?? {},
    inputTokens: (r.input_tokens as number) ?? 0,
    outputTokens: (r.output_tokens as number) ?? 0,
    cost: (r.cost as Run["cost"]) ?? null,
    insertedAt: r.inserted_at as string,
    updatedAt: (r.updated_at as string) ?? (r.inserted_at as string),
  };
}

export function parseEvent(e: Raw): RunEvent {
  return {
    id: e.id as number,
    sequence: e.sequence as number,
    eventType: e.event_type as string,
    payload: (e.payload as Raw) ?? {},
    source: (e.source as string) ?? "",
    insertedAt: e.inserted_at as string,
  };
}

export function parseAgent(a: Raw): AgentInfo {
  return {
    id: a.id as number,
    name: a.name as string,
    purpose: (a.purpose as string | null) ?? null,
    status: (a.status as string) ?? "active",
    model: (a.model as string) ?? "",
    systemPrompt: (a.system_prompt as string) ?? "",
    maxSteps: (a.max_steps as number) ?? 50,
    contextStrategy: (a.context_strategy as string) ?? "sliding_window",
    contextWindow: (a.context_window as number) ?? 20,
    archivedAt: (a.archived_at as string | null) ?? null,
    insertedAt: a.inserted_at as string,
    updatedAt: (a.updated_at as string) ?? (a.inserted_at as string),
  };
}

export function parseConversation(c: Raw): Conversation {
  return {
    id: c.id as number,
    agentId: c.subagent_id as number,
    key: c.key as string,
    summary: (c.summary as string | null) ?? null,
    messageCount: (c.message_count as number) ?? 0,
    tokenEstimate: (c.token_estimate as number) ?? 0,
    insertedAt: c.inserted_at as string,
    updatedAt: (c.updated_at as string) ?? (c.inserted_at as string),
  };
}

export function parseOutcome(o: Raw): Outcome {
  return {
    sequence: (o.sequence as number) ?? 0,
    label: o.label as string,
    score: (o.score as number | null) ?? null,
    text: (o.text as string | null) ?? null,
    key: (o.key as string | null) ?? null,
    by: (o.by as Raw) ?? {},
    insertedAt: o.inserted_at as string,
  };
}

export function parseGrant(g: Raw): Grant {
  const ref = (a: unknown) => (a ? (a as Grant["from"]) : null);
  return {
    id: g.id as number,
    from: ref(g.from),
    to: ref(g.to),
    door: g.door as string,
    createdBy: (g.created_by as string | null) ?? null,
    expiresAt: (g.expires_at as string | null) ?? null,
    insertedAt: g.inserted_at as string,
  };
}

function parseMilestone(m: Raw): Milestone {
  return {
    id: m.id as number,
    title: m.title as string,
    status: m.status as string,
    check: (m.check as string | null) ?? null,
    dueAt: (m.due_at as string | null) ?? null,
    completedAt: (m.completed_at as string | null) ?? null,
    evidence: (m.evidence as string | null) ?? null,
    needsApproval: Boolean(m.needs_approval),
    checkResult: m.check_result ?? null,
  };
}

export function parseGoalEntry(e: Raw): GoalEntry {
  return {
    kind: e.kind as string,
    at: e.at as string,
    data: (e.data as Raw) ?? {},
    runId: (e.run_id as number | null) ?? null,
    by: e.by ?? null,
  };
}

export function parseGoal(g: Raw): Goal {
  const metric = g.metric as Raw | null | undefined;
  const budget = g.budget as Raw | null | undefined;
  return {
    id: g.id as number,
    agentId: g.agent_id as number,
    subagentId: g.subagent_id as number,
    title: g.title as string,
    target: g.target as string,
    doneWhen: (g.done_when as string[]) ?? [],
    status: g.status as GoalStatus,
    statusNote: (g.status_note as string | null) ?? null,
    noteVersion: (g.note_version as number) ?? 0,
    startedAt: (g.started_at as string | null) ?? null,
    deadline: (g.deadline as string | null) ?? null,
    daysLeft: (g.days_left as number | null) ?? null,
    freshRuns: Boolean(g.fresh_runs),
    metric: metric
      ? ({
          name: metric.name,
          unit: metric.unit ?? null,
          target: metric.target ?? null,
          direction: metric.direction ?? "up",
          value: metric.value ?? null,
        } as GoalMetric)
      : null,
    checked: Boolean(g.checked),
    reviewCron: (g.review_cron as string | null) ?? null,
    budget: budget
      ? { usd: budget.usd as number, spentUsd: (budget.spent_usd as number | null) ?? null }
      : null,
    milestones: ((g.milestones as Raw[]) ?? []).map(parseMilestone),
    createdBy: (g.created_by as string | null) ?? null,
    publicPath: (g.public_path as string | null) ?? null,
    publicTools: (g.public_tools as string[]) ?? [],
    finishedAt: (g.finished_at as string | null) ?? null,
    insertedAt: g.inserted_at as string,
    updatedAt: g.updated_at as string,
    spentUsd: (g.spent_usd as string | null) ?? null,
    runs: (g.runs as number | null) ?? null,
    report: g.report ? parseGoalEntry(g.report as Raw) : null,
    metricSeries: (g.metric_series as unknown[]) ?? [],
    recentChanges: ((g.recent_changes as Raw[]) ?? []).map(parseGoalEntry),
  };
}

const GOAL_KEYS: Record<string, string> = {
  title: "title",
  target: "target",
  doneWhen: "done_when",
  deadline: "deadline",
  budgetUsd: "budget_usd",
  statusNote: "status_note",
  status: "status",
  dropMilestones: "drop_milestones",
  freshRuns: "fresh_runs",
  checker: "checker",
  reviewCron: "review_cron",
  reviewTimezone: "review_timezone",
  public: "public",
  publicTools: "public_tools",
};

function milestoneBody(m: GoalMilestoneInput): Record<string, unknown> {
  const body: Record<string, unknown> = { title: m.title };
  if (m.check !== undefined) body.check = m.check;
  if (m.dueAt !== undefined) body.due_at = m.dueAt;
  if (m.needsApproval !== undefined) body.needs_approval = m.needsApproval;
  return body;
}

/** The goal fields of a request body, snake_cased; fields left out stay out. */
function goalFields(
  goal: Partial<Omit<NewGoal, "deadline" | "budgetUsd" | "reviewCron">> & GoalChanges,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const [key, wire] of Object.entries(GOAL_KEYS)) {
    const value = (goal as Raw)[key];
    if (value !== undefined) body[wire] = value;
  }
  if (goal.metric !== undefined) body.metric = { ...goal.metric };
  if (goal.milestones !== undefined) body.milestones = goal.milestones.map(milestoneBody);
  if (goal.addMilestones !== undefined) body.add_milestones = goal.addMilestones.map(milestoneBody);
  return body;
}

export function parseAppAgent(a: Raw): AppAgent {
  const caps = (a.spend_caps as Raw) ?? {};
  return {
    id: a.id as number,
    name: a.name as string,
    slug: a.slug as string,
    archivedAt: (a.archived_at as string | null) ?? null,
    paused: Boolean(a.paused),
    pausedAt: (a.paused_at as string | null) ?? null,
    pausedReason: (a.paused_reason as string | null) ?? null,
    pausedUntil: (a.paused_until as string | null) ?? null,
    spendCaps: {
      hourlyUsd: (caps.hourly_usd as string | null) ?? null,
      dailyUsd: (caps.daily_usd as string | null) ?? null,
    },
    insertedAt: a.inserted_at as string,
  };
}

function parseToolInfo(t: Raw): ToolInfo {
  return {
    name: t.name as string,
    description: (t.description as string | null) ?? null,
    inputSchema: (t.input_schema as Raw) ?? {},
    source: (t.source as string | null) ?? null,
    sideEffect: Boolean(t.side_effect),
    pack: (t.pack as string | null) ?? null,
    credentials: (t.credentials as string[]) ?? [],
  };
}

function parseRunWebhook(w: Raw): RunWebhook {
  return {
    id: w.id as number,
    url: w.url as string,
    agentId: (w.agent_id as number | null) ?? null,
    events: (w.events as string[]) ?? [],
    enabled: Boolean(w.enabled),
    ...(w.secret !== undefined ? { secret: w.secret as string } : {}),
    insertedAt: w.inserted_at as string,
    updatedAt: w.updated_at as string,
  };
}

function parseRunWebhookTest(r: Raw): RunWebhookTestResult {
  return {
    status: r.status as string,
    ...(r.http_status !== undefined ? { httpStatus: r.http_status as number } : {}),
    ...(r.error !== undefined ? { error: r.error as string } : {}),
  };
}

function parseSpendWindow(w: unknown): AgentSpend["hourly"] {
  const r = (w as Raw) ?? {};
  return {
    spentUsd: (r.spent_usd as string) ?? "0",
    capUsd: (r.cap_usd as string | null) ?? null,
    resetsAt: r.resets_at as string,
    unpriced: (r.unpriced as AgentSpend["hourly"]["unpriced"]) ?? [],
  };
}

function usd(cap: SpendCap): string | null {
  return cap === null ? null : String(cap);
}

/** The body of `PUT /api/v2/agents/:agent`. */
export function definitionBody(
  subagents: AgentDefinition[],
  options: DefineOptions = {},
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    subagents: subagents.map(agentBody),
    channels: channelsBody(options.channels),
  };
  if (options.name !== undefined) body.name = options.name;
  return body;
}

function channelsBody(channels: Channels | undefined): Record<string, unknown>[] {
  if (!channels) return [];
  if (Array.isArray(channels)) return channels.map((c) => ({ ...c }));
  return Object.entries(channels).map(([name, to]) => ({ name, to: [...to] }));
}

function originRefused(err: unknown): boolean {
  if (!(err instanceof NornsApiError) || err.status !== 422) return false;
  const body = err.body as { error?: unknown } | undefined;
  return typeof body?.error === "object" && body.error !== null && "origin_run_id" in body.error;
}

export function parseAgentStatus(r: Raw): AgentStatus {
  return {
    status: r.status as string,
    agentId: (r.subagent_id ?? 0) as number,
    conversationId: r.conversation_id as number | null | undefined,
    conversationKey: r.conversation_key as string | null | undefined,
    runId: r.run_id as number | null | undefined,
    step: r.step as number | undefined,
    messageCount: r.message_count as number | undefined,
  };
}

// --- Parsers: agent records ---

function parseAgentRecord(a: Raw): AgentRecord {
  return {
    ...parseAppAgent(a),
    workers: (a.workers as string | null) ?? null,
    modelKeys: (a.model_keys as Record<string, string>) ?? {},
    definitionOwner: (a.definition_owner as string | null) ?? null,
  };
}

function parseAgentDefinitionVersion(v: Raw): AgentDefinitionVersion {
  const version: AgentDefinitionVersion = {
    number: v.number as number,
    diff: (v.diff as Raw) ?? {},
    summary: (v.summary as string | null) ?? null,
    insertedAt: v.inserted_at as string,
  };
  if (v.definition !== undefined) version.definition = (v.definition as Raw) ?? {};
  return version;
}

// --- Parsers: connectors and connections ---

function parseConnector(c: Raw): Connector {
  return {
    name: c.name as string,
    title: (c.title as string) ?? (c.name as string),
    summary: (c.summary as string) ?? "",
    needs: (c.needs as string) ?? "",
    secrets: (c.secrets as unknown[]) ?? [],
    config: (c.config as unknown[]) ?? [],
    served: (c.served as boolean) ?? false,
    hosted: (c.hosted as boolean) ?? false,
    firstParty: (c.first_party as boolean) ?? false,
  };
}

function parseConnection(c: Raw): Connection {
  return {
    id: c.id as number,
    name: c.name as string,
    connector: c.connector as string,
    agentId: (c.agent_id as number | null) ?? null,
    config: (c.config as Raw) ?? {},
    secretsSet: (c.secrets_set as string[]) ?? [],
    enabled: c.enabled as boolean,
    hosted: (c.hosted as boolean) ?? false,
    status: (c.status as string | null) ?? null,
    statusDetail: (c.status_detail as string | null) ?? null,
    statusAt: (c.status_at as string | null) ?? null,
    identity: c.identity ?? null,
    gateway: (c.gateway as string | null) ?? null,
    insertedAt: c.inserted_at as string,
    updatedAt: c.updated_at as string,
  };
}

function parseConnectionBinding(b: Raw): ConnectionBinding {
  return {
    agent: b.agent as string,
    agentId: b.agent_id as number,
    channel: (b.channel as string | null) ?? null,
    subagent: (b.subagent as string | null) ?? null,
    match: (b.match as Raw | null) ?? null,
    routeId: (b.route_id as number | null) ?? null,
  };
}

function parseConnectionMessage(m: Raw): ConnectionMessage {
  return {
    id: m.id as number,
    direction: m.direction as string,
    status: m.status as string,
    text: (m.text as string | null) ?? null,
    detail: m.detail ?? null,
    address: m.address ?? null,
    channel: (m.channel as string | null) ?? null,
    conversationKey: (m.conversation_key as string | null) ?? null,
    agentId: (m.agent_id as number | null) ?? null,
    subagentId: (m.subagent_id as number | null) ?? null,
    runId: (m.run_id as number | null) ?? null,
    insertedAt: m.inserted_at as string,
  };
}

function parseConnectionRoute(r: Raw): ConnectionRoute {
  return {
    id: r.id as number,
    agent: r.agent as string,
    agentId: r.agent_id as number,
    subagent: r.subagent as string,
    match: (r.match as Raw | null) ?? null,
    conversation: (r.conversation as string | null) ?? null,
    insertedAt: r.inserted_at as string,
  };
}

/** Keep only the keys a route match understands. */
function cleanRouteMatch(match: RouteMatch): Raw {
  const out: Raw = {};
  if (match.dm !== undefined) out.dm = match.dm;
  if (match.mention !== undefined) out.mention = match.mention;
  if (match.chats !== undefined) out.chats = match.chats;
  if (match.senders !== undefined) out.senders = match.senders;
  return out;
}

function parseOAuthProvider(p: Raw): OAuthProvider {
  return {
    id: p.id as number,
    name: p.name as string,
    preset: (p.preset as string | null) ?? null,
    agentId: (p.agent_id as number | null) ?? null,
    authorizeUrl: p.authorize_url as string,
    tokenUrl: p.token_url as string,
    userinfoUrl: (p.userinfo_url as string | null) ?? null,
    clientId: p.client_id as string,
    clientSecretSet: (p.client_secret_set as boolean) ?? false,
    scopes: (p.scopes as string[]) ?? [],
    authParams: (p.auth_params as Record<string, string>) ?? {},
    redirectUri: (p.redirect_uri as string | null) ?? null,
    insertedAt: p.inserted_at as string,
    updatedAt: p.updated_at as string,
  };
}

function parseOAuthGrant(g: Raw): OAuthGrant {
  return {
    id: g.id as number,
    provider: g.provider as string,
    agent: g.agent as string,
    agentId: g.agent_id as number,
    personId: (g.person_id as string | null) ?? null,
    personName: (g.person_name as string | null) ?? null,
    identity: g.identity ?? null,
    scopes: (g.scopes as string[]) ?? [],
    status: g.status as string,
    statusDetail: (g.status_detail as string | null) ?? null,
    expiresAt: (g.expires_at as string | null) ?? null,
    lastUsedAt: (g.last_used_at as string | null) ?? null,
    insertedAt: g.inserted_at as string,
    updatedAt: g.updated_at as string,
  };
}

function parseCredential(c: Raw): Credential {
  return {
    id: c.id as number,
    name: c.name as string,
    kind: c.kind as string,
    agentId: (c.agent_id as number | null) ?? null,
    hosts: (c.hosts as string[]) ?? [],
    oauthProvider: (c.oauth_provider as string | null) ?? null,
    secretSet: (c.secret_set as boolean) ?? false,
    lastUsedAt: (c.last_used_at as string | null) ?? null,
    insertedAt: c.inserted_at as string,
    updatedAt: c.updated_at as string,
  };
}

// --- Parsers: triggers and hooks ---

function parseTrigger(t: Raw): Trigger {
  return {
    id: t.id as number,
    subagentId: t.subagent_id as number,
    name: t.name as string,
    kind: t.kind as string,
    cron: (t.cron as string | null) ?? null,
    timezone: (t.timezone as string | null) ?? null,
    event: (t.event as string | null) ?? null,
    eventFilter: (t.event_filter as Raw | null) ?? null,
    message: t.message as string,
    conversationKey: (t.conversation_key as string | null) ?? null,
    enabled: t.enabled as boolean,
    lastFiredAt: (t.last_fired_at as string | null) ?? null,
    fireAt: (t.fire_at as string | null) ?? null,
    selfScheduled: (t.self_scheduled as boolean) ?? false,
    postTo: (t.post_to as Trigger["postTo"]) ?? null,
    createdByRunId: (t.created_by_run_id as number | null) ?? null,
    insertedAt: t.inserted_at as string,
    updatedAt: t.updated_at as string,
  };
}

function parseHook(h: Raw): Hook {
  return {
    id: h.id as number,
    subagentId: h.subagent_id as number,
    name: h.name as string,
    token: h.token as string,
    path: h.path as string,
    messagePath: (h.message_path as string | null) ?? null,
    conversationKeyPath: (h.conversation_key_path as string | null) ?? null,
    signatureType: (h.signature_type as string) ?? "none",
    enabled: h.enabled as boolean,
    insertedAt: h.inserted_at as string,
    updatedAt: h.updated_at as string,
  };
}

// --- Parsers: sessions, keys and workers ---

function parseSession(s: Raw): Session {
  return {
    id: s.id as number,
    key: s.key as string,
    subagentId: s.subagent_id as number,
    subagentName: (s.subagent_name as string | null) ?? null,
    gardId: (s.gard_id as number | null) ?? null,
    messageCount: (s.message_count as number) ?? 0,
    summary: (s.summary as string | null) ?? null,
    title: (s.title as string | null) ?? null,
    status: s.status as string,
    run: s.run ? parseRun(s.run as Raw) : null,
    firstMessage: s.first_message ?? null,
    archivedAt: (s.archived_at as string | null) ?? null,
    insertedAt: s.inserted_at as string,
    updatedAt: s.updated_at as string,
    ...(s.messages !== undefined ? { messages: s.messages as Raw[] } : {}),
    ...(s.runs !== undefined ? { runs: s.runs as SessionRun[] } : {}),
  };
}

function serializeKeyScope(scope: ApiKeyScope): Raw {
  if (scope.kind === "worker") {
    return { kind: "worker", gard_id: scope.gardId, capabilities: scope.capabilities };
  }
  const out: Raw = { kind: "api", agents: scope.agents };
  if (scope.actsForPeople !== undefined) out.acts_for_people = scope.actsForPeople;
  return out;
}

function parseApiKey(k: Raw): ApiKey {
  return {
    name: k.name as string,
    scope: k.scope as Raw,
    insertedAt: k.inserted_at as string,
  };
}

function parseApiKeyWithSpend(k: Raw): ApiKeyWithSpend {
  const caps = (k.spend_caps as Raw | undefined) ?? {};
  const spend: ApiKeyWithSpend["spend"] = {};
  for (const [window, w] of Object.entries((k.spend as Record<string, Raw> | undefined) ?? {})) {
    spend[window] = {
      spentUsd: w.spent_usd as string,
      resetsAt: (w.resets_at as string | null) ?? null,
    };
  }
  return {
    ...parseApiKey(k),
    spendCaps: {
      hourlyUsd: (caps.hourly_usd as string | null) ?? null,
      dailyUsd: (caps.daily_usd as string | null) ?? null,
    },
    spend,
  };
}

function parseWorker(w: Raw): ConnectedWorker {
  return {
    workerId: w.worker_id as string,
    capabilities: (w.capabilities as string[]) ?? [],
    tools: (w.tools as string[]) ?? [],
    toolCount: (w.tool_count as number) ?? 0,
    packs: (w.packs as Raw[]) ?? [],
    gard: w.gard ?? null,
    agents: w.agents ?? null,
    shared: (w.shared as boolean) ?? false,
    draining: (w.draining as boolean) ?? false,
    serverless: (w.serverless as boolean) ?? false,
    connectedAt: (w.connected_at as string | null) ?? null,
  };
}

// --- Parsers: serverless workers ---

function serializeServerlessTool(t: ServerlessWorkerTool): Raw {
  const out: Raw = { name: t.name, description: t.description, input_schema: t.inputSchema };
  if (t.pack !== undefined) out.pack = t.pack;
  return out;
}

function parseServerlessWorker(w: Raw): ServerlessWorker {
  return {
    id: w.id as number,
    workerId: w.worker_id as string,
    wakeUrl: w.wake_url as string,
    tools: ((w.tools as Raw[]) ?? []).map((t) => ({
      name: t.name as string,
      description: t.description as string,
      inputSchema: t.input_schema as Record<string, unknown>,
      ...(t.pack !== undefined && t.pack !== null ? { pack: t.pack as string } : {}),
    })),
    capabilities: (w.capabilities as string[]) ?? [],
    enabled: (w.enabled as boolean) ?? true,
    agents: w.agents as "all" | (number | string)[],
    awake: (w.awake as boolean) ?? false,
    lastWokenAt: (w.last_woken_at as string | null) ?? null,
    insertedAt: w.inserted_at as string,
    updatedAt: w.updated_at as string,
    ...(w.secret !== undefined ? { secret: w.secret as string } : {}),
  };
}

// --- Parsers: events ---

function parseEventRecord(e: Raw): EventRecord {
  return {
    id: e.id as number,
    event: e.event as string,
    payload: (e.payload as Record<string, unknown> | null) ?? null,
    source: (e.source as string | null) ?? null,
    agent: (e.agent as string | null) ?? null,
    run_id: (e.run_id as number | null) ?? null,
    at: e.at as string,
    deliveries: ((e.deliveries as Raw[]) ?? []).map(
      (d): EventDelivery => ({
        trigger_id: (d.trigger_id as number | null) ?? null,
        status: d.status as string,
        run_id: (d.run_id as number | null) ?? null,
        attempts: (d.attempts as number) ?? 0,
        error: (d.error as string | null) ?? null,
      }),
    ),
  };
}

// --- Parsers: run groups ---

function parseRunGroup(g: Raw): RunGroup {
  return {
    id: g.id as number,
    agentId: g.agent_id as number | string,
    name: (g.name as string | null) ?? null,
    status: g.status as RunGroup["status"],
    budgetUsd: (g.budget_usd as string | null) ?? null,
    metadata: (g.metadata as Raw) ?? {},
    createdBy: (g.created_by as string | null) ?? null,
    closedAt: (g.closed_at as string | null) ?? null,
    insertedAt: g.inserted_at as string,
  };
}

function parseRunGroupDetail(g: Raw): RunGroupDetail {
  return {
    ...parseRunGroup(g),
    runs: (g.runs as Record<string, number>) ?? {},
    spentUsd: (g.spent_usd as string) ?? "0",
    unpriced: ((g.unpriced as Raw[] | undefined) ?? []).map(
      (u): RunGroupUnpriced => ({
        model: (u.model as string | null) ?? null,
        inputTokens: u.input_tokens as number,
        outputTokens: u.output_tokens as number,
      }),
    ),
  };
}
