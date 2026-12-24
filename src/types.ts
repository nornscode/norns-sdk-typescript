import type { Caller } from "./tool.js";

/**
 * Where a run is: on the way, finished, parked on a human, or superseded by
 * a newer message (input policy steer or interrupt).
 */
export type RunStatus =
  | "pending"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "superseded"
  | "error";

/** How a run turned out, recorded any time after it. */
export interface Outcome {
  sequence: number;
  label: string;
  /** Higher is better. */
  score: number | null;
  text: string | null;
  key: string | null;
  /** Who recorded it, e.g. `{ kind: "api", key: "pls-web" }`. */
  by: Record<string, unknown>;
  insertedAt: string;
}

/** The question a run is parked on when its status is `"waiting"`. */
export interface WaitingFor {
  question: string;
  toolCallId: string;
  askedAt: string | undefined;
}

export interface Run {
  id: number;
  agentId: number;
  conversationId: number | null;
  parentRunId: number | null;
  /** The run whose tool call started this one. */
  originRunId: number | null;
  /** Set when a newer message took over under steer: the run that answers instead. */
  supersededByRunId: number | null;
  /** What started it (a source label, a trigger), as the server recorded it. */
  origin: Record<string, unknown>;
  /** Who it acts for, as the server verified it. */
  caller: Caller;
  /** Oldest first. */
  outcomes: Outcome[];
  gardId: number | null;
  status: RunStatus;
  triggerType: string;
  input: Record<string, unknown>;
  output: string | null;
  /** Present when `status` is `"waiting"`: answer it with `client.runs.reply()`. */
  waitingFor: WaitingFor | null;
  failureMetadata: Record<string, unknown>;
  inputTokens: number;
  outputTokens: number;
  /** Dollars as a decimal string, so nothing rounds them through a float. */
  cost: { usd: string; unpriced: boolean } | null;
  insertedAt: string;
  updatedAt: string;
}

export interface RunEvent {
  id: number;
  sequence: number;
  eventType: string;
  payload: Record<string, unknown>;
  source: string;
  insertedAt: string;
}

/** An agent as the server describes it. */
export interface AgentInfo {
  id: number;
  name: string;
  purpose: string | null;
  status: string;
  model: string;
  systemPrompt: string;
  maxSteps: number;
  contextStrategy: string;
  contextWindow: number;
  archivedAt: string | null;
  insertedAt: string;
  updatedAt: string;
}

/**
 * An Agent as the server describes it: the app (`"pls"`), which owns the
 * subagents, keys, caps and front doors.
 */
export interface AppAgent {
  id: number;
  name: string;
  slug: string;
  archivedAt: string | null;
  paused: boolean;
  pausedAt: string | null;
  pausedReason: string | null;
  /** Set when a spend cap paused it: when it resumes on its own. */
  pausedUntil: string | null;
  /** Dollars as decimal strings; null is no cap. */
  spendCaps: { hourlyUsd: string | null; dailyUsd: string | null };
  insertedAt: string;
}

/** One window of an Agent's spend. Dollars are decimal strings. */
export interface SpendWindow {
  spentUsd: string;
  capUsd: string | null;
  resetsAt: string;
  /** Usage on models with no price, which caps don't count. */
  unpriced: Array<{ model: string; input_tokens: number; output_tokens: number }>;
}

export interface AgentSpend {
  hourly: SpendWindow;
  daily: SpendWindow;
  paused: boolean;
}

/** A grant: one Agent may ask another at one of its doors. */
export interface Grant {
  id: number;
  /** The Agent that may ask. */
  from: AgentSummary | null;
  /** The Agent that is asked. */
  to: AgentSummary | null;
  door: string;
  createdBy: string | null;
  expiresAt: string | null;
  insertedAt: string;
}

export interface AgentSummary {
  id: number;
  slug: string;
  name: string;
}

/** What `client.listGrants()` returns. */
export interface Grants {
  /** The Agent's declared doors. */
  doors: unknown[];
  /** Who may ask it. */
  incoming: Grant[];
  /** Whom it may ask. */
  outgoing: Grant[];
}

export type GoalStatus = "active" | "paused" | "done" | "abandoned" | "missed";

/** A metric a goal tracks. `value` is the latest reading. */
export interface GoalMetric {
  name: string;
  unit: string | null;
  target: number | null;
  direction: "up" | "down";
  value: number | null;
}

export interface Milestone {
  id: number;
  title: string;
  status: string;
  check: string | null;
  dueAt: string | null;
  completedAt: string | null;
  evidence: string | null;
  needsApproval: boolean;
  checkResult: unknown;
}

/** One line of a goal's log: a note, metric reading, milestone or status change. */
export interface GoalEntry {
  kind: string;
  at: string;
  data: Record<string, unknown>;
  runId: number | null;
  by: unknown;
}

export interface Goal {
  id: number;
  agentId: number;
  subagentId: number;
  title: string;
  target: string;
  doneWhen: string[];
  status: GoalStatus;
  statusNote: string | null;
  noteVersion: number;
  startedAt: string | null;
  deadline: string | null;
  daysLeft: number | null;
  freshRuns: boolean;
  metric: GoalMetric | null;
  /** Subagent that grades each milestone's evidence, if one is set. */
  checked: boolean;
  reviewCron: string | null;
  budget: { usd: number; spentUsd: number | null } | null;
  milestones: Milestone[];
  createdBy: string | null;
  publicPath: string | null;
  publicTools: string[];
  finishedAt: string | null;
  insertedAt: string;
  updatedAt: string;
  /** Only on a goal read in full (`getGoal`, `createGoal`, ...). */
  spentUsd: string | null;
  runs: number | null;
  report: GoalEntry | null;
  metricSeries: unknown[];
  recentChanges: GoalEntry[];
}

export interface Conversation {
  id: number;
  agentId: number;
  key: string;
  summary: string | null;
  messageCount: number;
  tokenEstimate: number;
  insertedAt: string;
  updatedAt: string;
}

/** What `sendMessage()` returns. */
export interface MessageResult {
  runId: number;
  /** `"accepted"` when not waiting; otherwise the run's status when the wait ended. */
  status: "accepted" | RunStatus;
  output: string | null;
  conversationKey: string | undefined;
  /** The agent is parked on a question and will not move until it is answered. */
  isWaiting: boolean;
  /** A newer message interrupted it (input policy interrupt): nothing will answer. */
  isSuperseded: boolean;
  waitingFor: WaitingFor | null;
}

/** Every stream payload carries the run and agent it belongs to. */
interface Tagged {
  run_id: number;
  subagent_id: number;
}

/**
 * An event from a run as it happens, keyed by `type`. The terminal events
 * are `completed`, `error` and `superseded` (a newer message took over;
 * `client.runs.watch(superseded_by_run_id)` follows the run that answers). Unknown types pass through as
 * `{ type: string, data: object }` so a newer server never breaks a client.
 */
export type StreamEvent =
  | { type: "agent_started"; data: Tagged }
  | {
      type: "llm_response";
      data: Tagged & {
        step: number;
        finish_reason: string;
        content: string;
        tool_calls: Array<{ id: string; name: string; arguments: unknown }> | null;
      };
    }
  | { type: "tool_call"; data: Tagged & { name: string; arguments: unknown } }
  | {
      type: "tool_result";
      data: Tagged & {
        tool_call_id: string;
        name: string;
        content: string;
        [key: string]: unknown;
      };
    }
  | { type: "waiting_for_user"; data: Tagged & { tool_call_id: string; question: string } }
  | { type: "waiting_timer"; data: Tagged & { seconds: number; reason: string | null } }
  | { type: "context_compacted"; data: Tagged & { step: number; dropped: number; kept: number } }
  | { type: "completed"; data: Tagged & { output: string } }
  | { type: "error"; data: Tagged & { error: string } }
  | {
      type: "superseded";
      data: Tagged & { superseded_by_run_id: number | null; input_policy: string };
    }
  | { type: string; data: Tagged & Record<string, unknown> };

export const TERMINAL_EVENTS: ReadonlySet<string> = new Set(["completed", "error", "superseded"]);

/** Live state of a subagent's process (`GET /api/v2/subagents/{id}/status`). */
export interface AgentStatus {
  /**
   * `"stopped"` when no process is running; otherwise the process state, such
   * as `"idle"`, `"debouncing"`, `"running"`, `"awaiting_llm"`,
   * `"awaiting_tools"`, `"waiting"` or `"waiting_timer"`.
   */
  status: string;
  agentId: number;
  /** The fields below are only present while the process is running. */
  conversationId?: number | null;
  conversationKey?: string | null;
  runId?: number | null;
  step?: number;
  messageCount?: number;
}

// --- Agent records: /api/v2/agents ---

/** An Agent as `/api/v2/agents` lists it: an `AppAgent` and how it is served. */
export interface AgentRecord extends AppAgent {
  /** `"shared"` or the account's own workers. */
  workers: string | null;
  /** Provider to credential name; never the key. */
  modelKeys: Record<string, string>;
  /** Who owns its definition, e.g. `"code"` or `"norns"`. */
  definitionOwner: string | null;
}

/** One Agent with its subagents, as `getAgentRecord()` returns it. */
export interface AgentRecordDetail extends AgentRecord {
  subagents: AgentInfo[];
}

/** What `restoreAgent()` returns: the Agent, and the subagents restored or left archived. */
export interface RestoredAgent extends AgentRecord {
  restored: string[];
  skipped: string[];
}

/** One version of an Agent's definition. */
export interface AgentDefinitionVersion {
  number: number;
  diff: Record<string, unknown>;
  summary: string | null;
  insertedAt: string;
  /** Only on `getAgentDefinition()`, not in the version list. */
  definition?: Record<string, unknown>;
}

// --- Connectors and connections ---

/** A connector kind a connection can be made from, as `listConnectors()` returns it. */
export interface Connector {
  name: string;
  title: string;
  summary: string;
  needs: string;
  secrets: unknown[];
  config: unknown[];
  /** A gateway serving this connector is connected. */
  served: boolean;
  hosted: boolean;
  firstParty: boolean;
}

/** A messaging identity an Account's Agents share. Secrets are never returned, only their names. */
export interface Connection {
  id: number;
  name: string;
  connector: string;
  /** The Agent that may use it; null when any Agent may. */
  agentId: number | null;
  config: Record<string, unknown>;
  secretsSet: string[];
  enabled: boolean;
  hosted: boolean;
  status: string | null;
  statusDetail: string | null;
  statusAt: string | null;
  identity: unknown;
  gateway: string | null;
  insertedAt: string;
  updatedAt: string;
}

/** Where a connection's messages go, as `getConnection()` lists it. */
export interface ConnectionBinding {
  agent: string;
  agentId: number;
  channel: string | null;
  subagent: string | null;
  match: Record<string, unknown> | null;
  routeId: number | null;
}

/** One connection with its bindings, as `getConnection()` returns it. */
export interface ConnectionDetail extends Connection {
  bindings: ConnectionBinding[];
}

/** A message through a connection. */
export interface ConnectionMessage {
  id: number;
  direction: string;
  status: string;
  text: string | null;
  detail: unknown;
  address: unknown;
  channel: string | null;
  conversationKey: string | null;
  agentId: number | null;
  subagentId: number | null;
  runId: number | null;
  insertedAt: string;
}

/** A route from a connection to a subagent. */
export interface ConnectionRoute {
  id: number;
  agent: string;
  agentId: number;
  subagent: string;
  match: Record<string, unknown> | null;
  conversation: string | null;
  insertedAt: string;
}

/** How a route groups messages into conversations. */
export type RouteConversation = "thread" | "chat" | "sender";

/** What a route matches: direct messages, mentions, and/or listed chats or senders. */
export interface RouteMatch {
  dm?: boolean;
  mention?: boolean;
  chats?: string[];
  senders?: string[];
}

export interface CreateConnectionOptions {
  name: string;
  connector: string;
  config?: Record<string, unknown>;
  enabled?: boolean;
  hosted?: boolean;
  /** Write-only: lowercase names to strings, never returned. */
  secrets?: Record<string, string>;
  /** Agent id or slug. A key over every Agent may leave it out: any Agent may then use the connection. */
  agent?: number | string;
}

export interface UpdateConnectionOptions {
  name?: string;
  config?: Record<string, unknown>;
  enabled?: boolean;
  hosted?: boolean;
  secrets?: Record<string, string>;
  /**
   * Who may use the connection. Sent only when the key is present: an Agent id
   * or slug restricts it; `null` or `""` opens it to any Agent (a key over
   * every Agent only). Leave the key out to change nothing.
   */
  agent?: number | string | null;
}

export interface CreateConnectionRouteOptions {
  /** The subagent's name; an unknown one is a 422. */
  subagent: string;
  /** The subagent's Agent, by id or slug. */
  agent?: number | string;
  match?: RouteMatch;
  conversation?: RouteConversation;
}

export interface OAuthProvider {
  id: number;
  name: string;
  preset: string | null;
  agentId: number | null;
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string | null;
  clientId: string;
  /** Whether a client secret is stored; the secret itself is never returned. */
  clientSecretSet: boolean;
  scopes: string[];
  authParams: Record<string, string>;
  redirectUri: string | null;
  insertedAt: string;
  updatedAt: string;
}

export interface OAuthGrant {
  id: number;
  /** The OAuth app's name. */
  provider: string;
  /** The Agent's slug. */
  agent: string;
  agentId: number;
  personId: string | null;
  personName: string | null;
  identity: unknown;
  scopes: string[];
  status: string;
  statusDetail: string | null;
  expiresAt: string | null;
  lastUsedAt: string | null;
  insertedAt: string;
  updatedAt: string;
}

export interface CreateOAuthProviderOptions {
  /** Lowercase letters, digits, `-` and `_`; defaults to `preset` on the server. */
  name?: string;
  /** A built-in service; fills in the URLs and scopes left out. */
  preset?: string;
  authorizeUrl?: string;
  tokenUrl?: string;
  userinfoUrl?: string;
  clientId?: string;
  /** Write-only: never returned, only `clientSecretSet`. */
  clientSecret?: string;
  scopes?: string[];
  /** Extra authorize-URL parameters. */
  authParams?: Record<string, string>;
  /** Agent id or slug. A key over every Agent may leave it out: any Agent may then use the app. */
  agent?: number | string;
}

export interface UpdateOAuthProviderOptions {
  name?: string;
  authorizeUrl?: string;
  tokenUrl?: string;
  /**
   * The one optional URL. Sent only when the key is present: a URL sets it,
   * `null` clears it. Leave the key out to change nothing.
   */
  userinfoUrl?: string | null;
  clientId?: string;
  /** Write-only: rotates the stored secret. */
  clientSecret?: string;
  /** To clear, send `[]`. */
  scopes?: string[];
  /** To clear, send `{}`. */
  authParams?: Record<string, string>;
}

export interface Credential {
  id: number;
  name: string;
  /** `"secret"` or `"github_app"`. */
  kind: string;
  agentId: number | null;
  /** The only hosts the secret is ever sent to. */
  hosts: string[];
  /** The OAuth app whose token is used instead of a stored secret. */
  oauthProvider: string | null;
  /** Whether a secret is stored; the secret itself is never returned. */
  secretSet: boolean;
  lastUsedAt: string | null;
  insertedAt: string;
  updatedAt: string;
}

export interface CreateCredentialOptions {
  /** Lowercase letters, digits, `-` and `_`. */
  name: string;
  hosts?: string[];
  /** An OAuth app's name: use the caller's own token instead of a stored secret. */
  oauthProvider?: string;
  /** `"secret"` (the default) or `"github_app"`. */
  kind?: string;
  /** A `github_app`'s id. */
  appId?: string;
  /** Write-only: never returned, only `secretSet`. */
  secret?: string;
  /** Agent id or slug. A key over every Agent may leave it out: any Agent may then use the credential. */
  agent?: number | string;
}

export interface UpdateCredentialOptions {
  hosts?: string[];
  appId?: string;
  /** Write-only: rotates the stored secret. */
  secret?: string;
}

// --- Triggers, events and hooks ---

/** Where a trigger's runs post their answer. */
export interface TriggerPostTo {
  /** A connection's id or name. */
  connection: number | string;
  /** A chat id or name. */
  chat: string;
}

export interface Trigger {
  id: number;
  subagentId: number;
  name: string;
  /** `"schedule"`, `"event"` or `"once"`. */
  kind: string;
  cron: string | null;
  timezone: string | null;
  event: string | null;
  eventFilter: Record<string, unknown> | null;
  message: string;
  conversationKey: string | null;
  enabled: boolean;
  lastFiredAt: string | null;
  fireAt: string | null;
  selfScheduled: boolean;
  postTo: { connection: number | string; chat: string } | null;
  createdByRunId: number | null;
  insertedAt: string;
  updatedAt: string;
}

export interface CreateTriggerOptions {
  subagentId: number | string;
  name: string;
  /** What the run is started with. */
  message: string;
  /** `"schedule"` (the server default), `"event"` or `"once"`. */
  kind?: string;
  /** A schedule's cron: five fields, or an alias such as `@daily`. */
  cron?: string;
  /** IANA name; the server defaults to `Etc/UTC`. */
  timezone?: string;
  /** An event trigger's event name: `[a-z0-9][a-z0-9_.:-]{0,99}`. */
  event?: string;
  /** Top-level payload keys mapped to a string, number, bool or null that must match. */
  eventFilter?: Record<string, unknown>;
  /** Picks the conversation each run joins. */
  conversationKey?: string;
  enabled?: boolean;
  /** A one-off trigger's ISO 8601 datetime. */
  fireAt?: string;
  postTo?: TriggerPostTo;
}

/**
 * Only the options given are sent. `cron`, `event`, `conversationKey`,
 * `fireAt` and `postTo` are sent whenever the key is present, even as
 * `null`, which clears them.
 */
export interface UpdateTriggerOptions {
  name?: string;
  kind?: string;
  cron?: string | null;
  timezone?: string;
  event?: string | null;
  eventFilter?: Record<string, unknown>;
  message?: string;
  conversationKey?: string | null;
  enabled?: boolean;
  fireAt?: string | null;
  postTo?: TriggerPostTo | null;
}

export interface ListTriggersOptions {
  /** List one subagent's triggers. */
  subagentId?: number | string;
}

/** The answer to firing a trigger: the whole body, not under `data`. */
export interface FireTriggerResult {
  status: string;
  runId: number;
}

/** The answer to sending an event: the whole body, not under `data`. */
export interface SendEventResult {
  status: string;
  event: string;
  /** The triggers that started a run. */
  fired: unknown[];
  /** Triggers that matched but did not run (a busy conversation, most often). */
  skipped: unknown[];
}

export interface Hook {
  id: number;
  subagentId: number;
  name: string;
  /** Generated by the server. */
  token: string;
  path: string;
  messagePath: string | null;
  conversationKeyPath: string | null;
  /** `"none"`, `"github"`, `"stripe"` or `"slack"`. */
  signatureType: string;
  enabled: boolean;
  insertedAt: string;
  updatedAt: string;
}

export interface CreateHookOptions {
  subagentId: number | string;
  name: string;
  /** Where in the incoming JSON to read the run's message. */
  messagePath?: string;
  /** Where in the incoming JSON to read the conversation key. */
  conversationKeyPath?: string;
  /** `"none"` (the server default), `"github"`, `"stripe"` or `"slack"`. */
  signatureType?: string;
  /** Write-only; needed for any signature type but `"none"`. */
  signingSecret?: string;
  enabled?: boolean;
}

/** `messagePath` and `conversationKeyPath` are sent whenever the key is present; `null` clears them. */
export interface UpdateHookOptions {
  name?: string;
  messagePath?: string | null;
  conversationKeyPath?: string | null;
  signatureType?: string;
  /** Write-only: rotates the secret. */
  signingSecret?: string;
  enabled?: boolean;
}

// --- Sessions, keys and workers ---

/** How a session's run ended, as listed on a single session. */
export interface SessionRun {
  id: number;
  status: string;
}

/** A conversation across subagents; its id is the conversation id. */
export interface Session {
  id: number;
  key: string;
  subagentId: number;
  subagentName: string | null;
  gardId: number | null;
  messageCount: number;
  summary: string | null;
  title: string | null;
  /** The live state of its process, or `"stopped"`. */
  status: string;
  /** The latest run. */
  run: Run | null;
  /** The first user turn's content. */
  firstMessage: unknown;
  /** Set while the session is archived. */
  archivedAt: string | null;
  insertedAt: string;
  updatedAt: string;
  /** Only on `getSession()`. */
  messages?: Record<string, unknown>[];
  /** Only on `getSession()`. */
  runs?: SessionRun[];
}

export interface ListSessionsOptions {
  /** The server defaults to 100 and caps at 500. */
  limit?: number;
  /** `true` lists only the archived sessions. */
  archived?: boolean;
  /** `false` leaves out sub-subagent conversations. */
  subagents?: boolean;
}

/** `title` is sent whenever the key is present; `null` or blank clears it. */
export interface UpdateSessionOptions {
  title?: string | null;
}

export interface DeleteSessionOptions {
  /** Archive even while the latest run is active (otherwise a 409). */
  force?: boolean;
}

/** What a key may reach. */
export type ApiKeyScope =
  | {
      kind: "api";
      /** `"all"`, `"created"` (a creator key) or a list of agent ids or slugs. */
      agents: "all" | "created" | (number | string)[];
      actsForPeople?: boolean;
    }
  | {
      kind: "worker";
      gardId: number;
      /** A non-empty subset of `"llm"` and `"tools"`. */
      capabilities: string[];
    };

export interface ApiKey {
  name: string;
  /** The scope as the server stores it (wire shape). */
  scope: Record<string, unknown>;
  insertedAt: string;
}

/** A key as created: `token` is shown only here, once. */
export interface CreatedApiKey extends ApiKey {
  token: string;
}

/** A creator key's spend caps in USD; `null` is no cap. */
export interface KeySpendCaps {
  hourlyUsd: string | null;
  dailyUsd: string | null;
}

/** What a creator key's Agents have spent in one window. */
export interface KeySpendWindow {
  spentUsd: string;
  resetsAt: string | null;
}

/** A creator key with its caps and spend, keyed by window. */
export interface ApiKeyWithSpend extends ApiKey {
  spendCaps: KeySpendCaps;
  spend: Record<string, KeySpendWindow>;
}

/** Spend caps to set; a `null` removes that cap, a key left out is unchanged. */
export interface UpdateCreatorKeyOptions {
  spendCaps: {
    hourlyUsd?: number | null;
    dailyUsd?: number | null;
  };
}

export interface CreateKeyOptions {
  /** 1 to 100 characters, unique in the account. */
  name: string;
  scope: ApiKeyScope;
}

/** A worker currently connected to the account. */
export interface ConnectedWorker {
  workerId: string;
  capabilities: string[];
  /** Tool names. */
  tools: string[];
  toolCount: number;
  packs: { pack: string; tools: string[] }[] | Record<string, unknown>[];
  gard: unknown;
  agents: unknown;
  shared: boolean;
  draining: boolean;
  serverless: boolean;
  connectedAt: string | null;
}

// --- Serverless workers and stand-ins ---

/** A tool a serverless worker declares. */
export interface ServerlessWorkerTool {
  name: string;
  description: string;
  /** A JSON schema; sent as `input_schema`. */
  inputSchema: Record<string, unknown>;
  /** Matches `[a-z0-9][a-z0-9_.-]{0,62}`. */
  pack?: string;
}

/** A serverless worker, declared once and woken by Norns when work arrives. */
export interface ServerlessWorker {
  /** The numeric row id the other calls take, not `workerId`. */
  id: number;
  workerId: string;
  wakeUrl: string;
  tools: ServerlessWorkerTool[];
  /** A subset of `"llm"` and `"tools"`. */
  capabilities: string[];
  enabled: boolean;
  /** `"all"` or the agent ids. */
  agents: "all" | (number | string)[];
  awake: boolean;
  lastWokenAt: string | null;
  insertedAt: string;
  updatedAt: string;
  /** Only on the `createServerlessWorker()` response, once. */
  secret?: string;
}

/** There is no `secret` option: the server generates it. */
export interface CreateServerlessWorkerOptions {
  /** Unique in the account. */
  workerId: string;
  /** The http(s) URL Norns calls to wake the worker. */
  wakeUrl: string;
  tools?: ServerlessWorkerTool[];
  /** A non-empty subset of `"llm"` and `"tools"`; the server defaults to `["tools"]`. */
  capabilities?: string[];
  /** The server defaults to true. */
  enabled?: boolean;
  /** `"all"` or a non-empty list of agent ids or slugs; the server defaults to the default agent. */
  agents?: "all" | (number | string)[];
}

/** Only the fields given are sent. */
export interface UpdateServerlessWorkerOptions {
  workerId?: string;
  wakeUrl?: string;
  tools?: ServerlessWorkerTool[];
  capabilities?: string[];
  enabled?: boolean;
  agents?: "all" | (number | string)[];
}

/** The answer to a wake: the wake was queued, not that the worker connected. */
export interface WakeServerlessWorkerResult {
  workerId: string;
  /** `"waking"`. */
  status: string;
}

export interface StandInsOptions {
  /** Default: the first `person:` owner of a subagent that names the credentials. */
  person?: string;
}

/** Stand-in tokens for work outside a run; the secrets are never included. */
export interface StandIns {
  person: string;
  /** Credential name to its `nst_...` stand-in token. */
  standIns: Record<string, string>;
  agentId: number;
  /** Seconds the stand-ins last (300). */
  expiresIn: number;
}

// --- Run summary, fork, tools, run webhooks ---

/** A fixed-size account of what a run did, as the server builds it (`GET /api/v2/runs/{id}/summary`). */
export type RunSummary = Record<string, unknown>;

/** What `runs.fork()` returns: the new run and the subagent it runs under. */
export interface ForkResult {
  runId: number;
  /** The subagent the forked run runs under (a variant if a prompt or model was overridden). */
  agentId: number;
  run: Run;
}

/** A tool a subagent in this account can call right now. */
export interface ToolInfo {
  name: string;
  description: string | null;
  inputSchema: Record<string, unknown>;
  /** Where the tool runs, e.g. `"builtin"` or `"worker"`. */
  source: string | null;
  sideEffect: boolean;
  pack: string | null;
  credentials: string[];
}

/** What `listTools()` returns: the tools and `meta`, which explains an empty list. */
export interface ToolList {
  tools: ToolInfo[];
  /** Workers connected and whether an LLM worker is available, as the server reports. */
  meta: Record<string, unknown>;
}

/** One tool's health over a window. */
export interface ToolHealth {
  /** The server's row as is (calls, failures, latency, result size, context tokens). */
  [key: string]: unknown;
}

/** What `toolsHealth()` returns: the rows and the window the server used. */
export interface ToolsHealth {
  tools: ToolHealth[];
  /** The window in days the server actually used (it defaults to 7 and caps at 90). */
  days: number | null;
  meta: Record<string, unknown>;
}

/** An event a run webhook can subscribe to. */
export type RunWebhookEvent = "run.waiting" | "run.completed" | "run.failed" | "run.superseded";

/** A run webhook: the server POSTs run events to `url`. */
export interface RunWebhook {
  id: number;
  url: string;
  /** The Agent it hears; null hears every Agent. */
  agentId: number | null;
  events: string[];
  enabled: boolean;
  /** The signing secret. Only on the `createRunWebhook()` response, never again. */
  secret?: string;
  insertedAt: string;
  updatedAt: string;
}

/** What `testRunWebhook()` reports about the sample delivery. */
export interface RunWebhookTestResult {
  /** `"delivered"`, `"rejected"` (the receiver answered non-2xx) or `"unreachable"`. */
  status: "delivered" | "rejected" | "unreachable" | (string & {});
  /** The receiver's status, when `rejected`. */
  httpStatus?: number;
  /** What went wrong, when `unreachable`. */
  error?: string;
}

export interface ListEventsOptions {
  /** Only events with this name. */
  event?: string;
  /** Default 50; the server clamps it to 1..200. */
  limit?: number;
}

/** One delivery of an event to a trigger. Raw snake_case fields, as the server sends them. */
export interface EventDelivery {
  trigger_id: number | null;
  /** `pending`, `delivered`, `failed` or `dropped`. */
  status: string;
  run_id: number | null;
  attempts: number;
  /** The last error word (`busy`, ...), if any. */
  error: string | null;
}

/** An event as `listEvents()` returns it. Raw snake_case fields, as the server sends them. */
export interface EventRecord {
  id: number;
  /** The event name. */
  event: string;
  payload: Record<string, unknown> | null;
  source: string | null;
  /** Slug of the agent that published it, if any. */
  agent: string | null;
  run_id: number | null;
  /** ISO 8601 time the event was recorded. */
  at: string;
  deliveries: EventDelivery[];
}

export type RunGroupStatus = "open" | "closed" | "over_budget" | "cancelled";

export interface ListRunGroupsOptions {
  /** Only groups in this status. */
  status?: RunGroupStatus;
}

export interface CreateRunGroupOptions {
  /** At most 200 characters. */
  name?: string;
  /** Spend cap in dollars; must be above 0. */
  budgetUsd?: number | string;
  metadata?: Record<string, unknown>;
}

export interface UpdateRunGroupOptions {
  /** `null` clears the name. */
  name?: string | null;
  /** `null` removes the cap. Raising it above the spend reopens an `over_budget` group. */
  budgetUsd?: number | string | null;
  metadata?: Record<string, unknown>;
}

export interface ListRunGroupRunsOptions {
  /** Only runs in this status. */
  status?: string;
  /** Default 100; the server clamps it to 1..500. */
  limit?: number;
}

/** A run group as `listRunGroups()` returns it. */
export interface RunGroup {
  id: number;
  agentId: number | string;
  name: string | null;
  status: RunGroupStatus;
  /** Dollars as a decimal string, so nothing rounds them through a float; `null` means no cap. */
  budgetUsd: string | null;
  metadata: Record<string, unknown>;
  createdBy: string | null;
  closedAt: string | null;
  insertedAt: string;
}

/** A run group in full, as every other run group operation returns it. */
export interface RunGroupDetail extends RunGroup {
  /** Count of the group's runs per run status. */
  runs: Record<string, number>;
  /** Dollars spent, as a decimal string. */
  spentUsd: string;
  /** Models whose usage has no price, with their token counts; empty when all spend is priced. */
  unpriced: RunGroupUnpriced[];
}

/** A model whose usage in a run group has no price. */
export interface RunGroupUnpriced {
  model: string | null;
  inputTokens: number;
  outputTokens: number;
}
