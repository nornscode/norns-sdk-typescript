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
