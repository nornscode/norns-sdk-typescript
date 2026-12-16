import type { ToolDefinition } from "./tool.js";

/** @deprecated Norns never read it; a conversation starts from a `conversationKey` on the message. */
export type AgentMode = "task" | "conversation";
export type CheckpointPolicy = "every_step" | "on_tool_call" | "manual";
export type ContextStrategy = "sliding_window" | "none";
export type OnFailure = "stop" | "retry_last_step";
export type SubagentConversation = "per_launch" | "per_parent";
/** What a message does when the agent's conversation is already working. */
export type InputPolicy = "queue" | "steer" | "interrupt";
/** Its place in the Agent's graph, pinned. */
export type AgentRole = "entry_point" | "subagent";
/** Norns' built-in tools, which `builtins` picks from. */
export type BuiltinTool =
  | "wait"
  | "ask_human"
  | "launch_agent"
  | "list_agents"
  | "inspect_run"
  | "history_describe"
  | "history_search"
  | "history_query"
  | "schedule"
  | "list_schedules"
  | "cancel_schedule";

export const BUILTIN_TOOLS: readonly BuiltinTool[] = [
  "wait",
  "ask_human",
  "launch_agent",
  "list_agents",
  "inspect_run",
  "history_describe",
  "history_search",
  "history_query",
  "schedule",
  "list_schedules",
  "cancel_schedule",
];

/**
 * Who may use which tools. `tools` are names or `"prefix_*"`; `callers` are
 * `"owner"`, a kind (`"person"`, `"agent"`, `"trigger"`, `"api"`) or
 * `"<kind>:<id>"`. `shared: false` turns the tools off for requests from
 * shared channels.
 */
export interface CallerRule {
  tools: string[];
  callers: string[];
  shared?: boolean;
}

/** Fold older history into a summary once a response reports `compactAt` input tokens. */
export interface ContextPolicy {
  compactAt: number;
  /** Messages kept verbatim after the fold. */
  keep: number;
}

/** What this agent may do with `launch_agent` and `list_agents`. */
export interface SubagentPolicy {
  mode?: "open" | "allowlist" | "disabled";
  allowedAgents?: string[];
  allowListAgents?: boolean;
  maxDepth?: number;
}

export interface AgentOptions {
  name: string;
  /** Shown to other agents by `list_agents`. */
  purpose?: string;
  /**
   * The model name as the provider knows it, e.g. `"claude-sonnet-5"`,
   * `"gpt-4o"`. Prefix it (`"openai/gpt-4o"`) to pin the provider.
   */
  model?: string;
  systemPrompt?: string;
  /** What this worker serves for the agent (see `allowedTools` for what it is offered). */
  tools?: ToolDefinition[];
  /** @deprecated Ignored. Norns never read it; send a message with a `conversationKey` instead. */
  mode?: AgentMode;
  checkpointPolicy?: CheckpointPolicy;
  contextStrategy?: ContextStrategy;
  contextWindow?: number;
  maxSteps?: number;
  onFailure?: OnFailure;
  /** Pair with `contextStrategy: "none"`; the summarisation is served by this worker. */
  contextPolicy?: ContextPolicy;
  /**
   * The ceiling on one response, not on the history. Unset leaves it to the
   * worker (8192). Raise it for an agent whose turns are long.
   */
  maxTokens?: number;
  /**
   * Names from `tools` this agent is offered. Unset offers every tool
   * registered in the tenant, other agents' included. Built-ins don't belong
   * here: `builtins` picks those.
   */
  allowedTools?: string[];
  /**
   * The Norns built-ins this agent is offered. Unset offers every one; `[]`
   * offers none. The server also refuses a call to one left out.
   */
  builtins?: BuiltinTool[];
  /**
   * Tool packs whose tools this agent is offered, alongside `allowedTools`.
   * Resolved on the server each time tools are offered, so a tool added to a
   * pack later is included. Setting it limits the agent to these packs plus
   * `allowedTools`.
   */
  packs?: string[];
  /** Who counts as the owner for `callerRules`: `"<kind>:<id>"`, e.g. `"person:slack-acme:U123"`. */
  owners?: string[];
  /**
   * Rules on who may use which tools. Personal tools, owner only and never
   * in a shared channel:
   *
   *     callerRules: [{ tools: ["gmail_*"], callers: ["owner", "trigger"], shared: false }]
   */
  callerRules?: CallerRule[];
  subagents?: SubagentPolicy;
  /** When launched by another agent: a fresh conversation per launch, or one per parent. */
  subagentConversation?: SubagentConversation;
  /**
   * What a message does while this agent's conversation is working:
   * `"queue"` (the server's default), `"steer"` (supersede the run under
   * way and answer every unanswered message in a new one) or `"interrupt"`
   * (supersede it, start nothing). Unset leaves it to the server.
   */
  inputPolicy?: InputPolicy;
  /** Under steer or interrupt, how long a new run waits for more messages (server default 1500 ms). */
  debounceMs?: number;
  /**
   * Pin its role in the Agent's graph. Unset leaves it to the server, which
   * works it out from launches and channels.
   */
  role?: AgentRole;
  /** Subagents built from one pattern share a family; the dashboard folds them. */
  family?: string;
}

/** A complete agent definition: `defineAgent()`'s result. */
export interface AgentDefinition {
  readonly name: string;
  readonly purpose: string | undefined;
  readonly model: string;
  readonly systemPrompt: string;
  readonly tools: readonly ToolDefinition[];
  readonly checkpointPolicy: CheckpointPolicy;
  readonly contextStrategy: ContextStrategy;
  readonly contextWindow: number;
  readonly maxSteps: number;
  readonly onFailure: OnFailure;
  readonly contextPolicy: ContextPolicy | undefined;
  readonly maxTokens: number | undefined;
  readonly allowedTools: readonly string[] | undefined;
  readonly subagents: SubagentPolicy | undefined;
  readonly subagentConversation: SubagentConversation | undefined;
  readonly builtins: readonly BuiltinTool[] | undefined;
  readonly packs: readonly string[] | undefined;
  readonly owners: readonly string[] | undefined;
  readonly callerRules: readonly CallerRule[] | undefined;
  readonly inputPolicy: InputPolicy | undefined;
  readonly debounceMs: number | undefined;
  readonly role: AgentRole | undefined;
  readonly family: string | undefined;
}

export const DEFAULT_MODEL = "claude-sonnet-5";

const SUBAGENT_CONVERSATIONS: readonly string[] = ["per_launch", "per_parent"];
const INPUT_POLICIES: readonly string[] = ["queue", "steer", "interrupt"];
const ROLES: readonly string[] = ["entry_point", "subagent"];

/**
 * Define an agent. Defaults are filled in and the combination is checked
 * here, so a mistake fails where it was written rather than on the server.
 */
export function defineAgent(options: AgentOptions): AgentDefinition {
  const name = options.name?.trim();
  if (!name) throw new Error("defineAgent(): name is required");

  const tools = options.tools ?? [];
  const known = new Set(tools.map((t) => t.name));
  if (known.size !== tools.length) {
    throw new Error(`Agent '${name}': tool names must be unique`);
  }

  if (options.allowedTools) {
    const unknown = options.allowedTools.filter((n) => !known.has(n));
    if (unknown.length > 0) {
      throw new Error(
        `Agent '${name}': allowedTools names ${JSON.stringify(unknown)} are not in its tools ` +
          `(${JSON.stringify([...known].sort())}); built-ins are chosen with builtins`,
      );
    }
  }

  if (
    options.subagentConversation !== undefined &&
    !SUBAGENT_CONVERSATIONS.includes(options.subagentConversation)
  ) {
    throw new Error(
      `Agent '${name}': subagentConversation must be one of ${SUBAGENT_CONVERSATIONS.join(", ")}`,
    );
  }

  if (options.builtins) {
    const unknown = options.builtins.filter((n) => !BUILTIN_TOOLS.includes(n));
    if (unknown.length > 0) {
      throw new Error(
        `Agent '${name}': builtins names ${JSON.stringify(unknown)} are not Norns built-ins ` +
          `(${BUILTIN_TOOLS.join(", ")})`,
      );
    }
  }

  if (options.inputPolicy !== undefined && !INPUT_POLICIES.includes(options.inputPolicy)) {
    throw new Error(`Agent '${name}': inputPolicy must be one of ${INPUT_POLICIES.join(", ")}`);
  }

  if (options.role !== undefined && !ROLES.includes(options.role)) {
    throw new Error(`Agent '${name}': role must be one of ${ROLES.join(", ")}`);
  }

  if (
    options.debounceMs !== undefined &&
    !(
      Number.isInteger(options.debounceMs) &&
      options.debounceMs >= 0 &&
      options.debounceMs <= 10_000
    )
  ) {
    throw new Error(`Agent '${name}': debounceMs must be an integer from 0 to 10000`);
  }

  if (
    options.maxTokens !== undefined &&
    !(Number.isInteger(options.maxTokens) && options.maxTokens > 0)
  ) {
    throw new Error(`Agent '${name}': maxTokens must be a positive integer`);
  }

  return Object.freeze({
    name,
    purpose: options.purpose,
    model: options.model ?? DEFAULT_MODEL,
    systemPrompt: options.systemPrompt ?? "",
    tools: Object.freeze([...tools]),
    checkpointPolicy: options.checkpointPolicy ?? "on_tool_call",
    contextStrategy: options.contextStrategy ?? "sliding_window",
    contextWindow: options.contextWindow ?? 20,
    maxSteps: options.maxSteps ?? 50,
    onFailure: options.onFailure ?? "retry_last_step",
    contextPolicy: options.contextPolicy,
    maxTokens: options.maxTokens,
    allowedTools: options.allowedTools ? Object.freeze([...options.allowedTools]) : undefined,
    subagents: options.subagents,
    subagentConversation: options.subagentConversation,
    builtins: options.builtins ? Object.freeze([...options.builtins]) : undefined,
    packs: options.packs ? Object.freeze([...options.packs]) : undefined,
    owners: options.owners ? Object.freeze([...options.owners]) : undefined,
    callerRules: options.callerRules
      ? Object.freeze(options.callerRules.map((r) => ({ ...r })))
      : undefined,
    inputPolicy: options.inputPolicy,
    debounceMs: options.debounceMs,
    role: options.role,
    family: options.family,
  });
}

/**
 * The REST body that creates or updates the agent. Policies go only when
 * set: the update replaces `model_config` whole, so dropping one from the
 * definition drops it on the server too.
 */
export function agentBody(agent: AgentDefinition): Record<string, unknown> {
  const modelConfig: Record<string, unknown> = {
    checkpoint_policy: agent.checkpointPolicy,
    context_strategy: agent.contextStrategy,
    context_window: agent.contextWindow,
    on_failure: agent.onFailure,
    context_policy: agent.contextPolicy
      ? { compact_at: agent.contextPolicy.compactAt, keep: agent.contextPolicy.keep }
      : null,
    max_tokens: agent.maxTokens ?? null,
  };
  if (agent.inputPolicy !== undefined) modelConfig.input_policy = agent.inputPolicy;
  if (agent.debounceMs !== undefined) modelConfig.debounce_ms = agent.debounceMs;
  const tools: Record<string, unknown> = {};
  if (agent.allowedTools || agent.packs) {
    tools.mode = "allowlist";
    tools.allowed_tools = [...(agent.allowedTools ?? [])];
    if (agent.packs) tools.packs = [...agent.packs];
  }
  if (agent.builtins) tools.builtins = [...agent.builtins];
  if (agent.owners) tools.owners = [...agent.owners];
  if (agent.callerRules) {
    tools.caller_rules = agent.callerRules.map((r) => {
      const rule: Record<string, unknown> = { tools: [...r.tools], callers: [...r.callers] };
      if (r.shared !== undefined) rule.shared = r.shared;
      return rule;
    });
  }
  if (Object.keys(tools).length > 0) modelConfig.tools = tools;
  if (agent.subagents) {
    const s = agent.subagents;
    const policy: Record<string, unknown> = {};
    if (s.mode !== undefined) policy.mode = s.mode;
    if (s.allowedAgents !== undefined) policy.allowed_agents = [...s.allowedAgents];
    if (s.allowListAgents !== undefined) policy.allow_list_agents = s.allowListAgents;
    if (s.maxDepth !== undefined) policy.max_depth = s.maxDepth;
    modelConfig.subagents = policy;
  }
  if (agent.subagentConversation) {
    modelConfig.subagent_conversation = agent.subagentConversation;
  }

  const body: Record<string, unknown> = {
    name: agent.name,
    system_prompt: agent.systemPrompt,
    model: agent.model,
    max_steps: agent.maxSteps,
    model_config: modelConfig,
  };
  if (agent.purpose !== undefined) body.purpose = agent.purpose;
  if (agent.role !== undefined) body.role = agent.role;
  if (agent.family !== undefined) body.family = agent.family;
  return body;
}

/**
 * One agent or several, as a list. Names must be unique: the second would
 * overwrite the first on the server.
 */
export function agentList(agents: AgentDefinition | AgentDefinition[]): AgentDefinition[] {
  const items = Array.isArray(agents) ? [...agents] : [agents];
  if (items.length === 0) throw new Error("A worker needs at least one agent");
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const a of items) {
    if (seen.has(a.name)) dupes.add(a.name);
    seen.add(a.name);
  }
  if (dupes.size > 0) {
    throw new Error(
      `Agent names must be unique on one worker: ${JSON.stringify([...dupes].sort())}`,
    );
  }
  return items;
}

/**
 * Every agent's tools, one per name. A tool task names only the tool, so
 * two different tools under one name cannot both be served.
 */
export function toolsByName(agents: AgentDefinition[]): Map<string, ToolDefinition> {
  const tools = new Map<string, ToolDefinition>();
  const owners = new Map<string, string>();
  for (const agent of agents) {
    for (const t of agent.tools) {
      const existing = tools.get(t.name);
      if (existing === undefined) {
        tools.set(t.name, t);
        owners.set(t.name, agent.name);
      } else if (existing !== t) {
        throw new Error(
          `Agents '${owners.get(t.name)}' and '${agent.name}' have different tools named ` +
            `'${t.name}'; tools are dispatched by name, so share one definition or rename one`,
        );
      }
    }
  }
  return tools;
}
