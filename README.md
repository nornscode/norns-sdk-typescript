# norns-sdk

[![CI](https://github.com/nornscode/norns-sdk-typescript/actions/workflows/ci.yml/badge.svg)](https://github.com/nornscode/norns-sdk-typescript/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/norns-sdk)](https://www.npmjs.com/package/norns-sdk)
[![Node 22+](https://img.shields.io/badge/node-22%2B-brightgreen)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

TypeScript SDK for [Norns](https://github.com/nornscode/norns), the durable agent runtime.

```bash
npm install norns-sdk zod @ai-sdk/anthropic
```

The SDK has two parts. `NornsWorker` connects to Norns, registers your agents, and serves their LLM and tool calls. `NornsClient` sends messages and reads results from application code: your web backend, Slack bot, CLI, whatever.

LLM calls go through the [AI SDK](https://ai-sdk.dev), so any `@ai-sdk/*` provider works; install the one your models need. Norns never sees your API keys. Your worker makes every external call.

## Worker

```ts
import { NornsWorker, defineAgent, tool } from "norns-sdk";
import { z } from "zod";

const searchDocs = tool({
  name: "search_docs",
  description: "Search product documentation.",
  input: z.object({ query: z.string() }),
  execute: async ({ query }) => db.vectorSearch(query),
});

const sendEmail = tool({
  name: "send_email",
  description: "Send an email to a customer.",
  input: z.object({ to: z.string().email(), subject: z.string(), body: z.string() }),
  sideEffect: true,
  execute: async ({ to, subject, body }) => {
    await smtp.send({ to, subject, body });
    return `Email sent to ${to}`;
  },
});

const supportBot = defineAgent({
  name: "support-bot",
  model: "claude-sonnet-5",
  systemPrompt: "You are a customer support agent. Look up docs and help customers.",
  tools: [searchDocs, sendEmail],
});

const worker = new NornsWorker({ agents: [supportBot] });
await worker.start();
```

`start()` registers the agents over REST, connects over WebSocket, and resolves once Norns has accepted the worker. The open socket keeps the process alive, so the rest of your program can carry on. The URL and key come from `NORNS_URL` and `NORNS_API_KEY`, or pass `url` and `apiKey`. LLM keys come from the provider's own variable (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, ...).

### Models

An LLM task names a model, not a provider. By default the worker infers the provider from the name (`claude-*` is Anthropic, `gpt-*` is OpenAI, `gemini-*` is Google, `mistral-*` is Mistral) and loads its `@ai-sdk/*` package. Prefix the model (`"openai/gpt-4o"`) to pin one.

To take over, pass `models`: a provider, a registry from `createProviderRegistry()`, or a function from model name to model.

```ts
import { createAnthropic } from "@ai-sdk/anthropic";

const worker = new NornsWorker({
  agents: [supportBot],
  models: createAnthropic({ baseURL: process.env.ANTHROPIC_PROXY }),
});
```

A worker with no LLM access at all can still serve tools: `capabilities: ["tools"]`.

### Gards

A [gard](https://github.com/nornscode/norns/blob/main/docs/gards.md) pins all of a run's tool dispatch to one worker: worker affinity for coding agents and other filesystem-bound work. Create one (`nornsctl gards create` prints the claim token once), then claim it:

```ts
const worker = new NornsWorker({ agents: [coder], gard: 3, claimToken: "tok_..." });
```

A worker in a gard serves only runs bound to that gard, and vice versa. Tools can expose service ports for the dashboard; the gard is inferred from the connection:

```ts
execute: async ({ port }, ctx) => {
  await startDevServer(port);
  await ctx.worker.registerPort(port, { name: "react", url: `http://localhost:${port}` });
  return "started";
}
```

A fatally rejected claim (bad token, destroyed gard) rejects `start()` with `JoinError` instead of reconnect-looping. If the gard is destroyed while the worker is connected, `worker.stopped` rejects with `GardDestroyedError`.

A worker inside a gard should hold a [scoped key](https://github.com/nornscode/norns/blob/main/docs/gards.md#scoped-worker-keys) (`nrnw_...`) rather than the tenant key: it can join the worker socket, claim its gard and serve tasks, and nothing else. With one, `start()` skips the agent registration, since the key cannot reach the REST API; register the definitions with a tenant key instead. Pass `capabilities: ["tools"]` for a worker with no LLM access, matching what the key allows. If the key is revoked while the worker is connected, `worker.stopped` rejects with `KeyRevokedError`.

```ts
const worker = new NornsWorker({ agents: [coder], gard: 3, claimToken: "tok_...", capabilities: ["tools"] });
```

### Shutdown

On SIGTERM or SIGINT the worker drains instead of dying mid-task: it tells Norns to stop sending it work, finishes the tasks it holds, reports their results, leaves the channel, and the process exits. Tasks still running after `shutdownTimeoutMs` (default 30 seconds, or `NORNS_SHUTDOWN_TIMEOUT` in seconds) are dropped and Norns re-dispatches them. A second signal exits at once.

```ts
const worker = new NornsWorker({ agents: [supportBot], shutdownTimeoutMs: 60_000 });
await worker.start();
await worker.stopped; // resolves after a drain
```

`worker.stop()` requests the same drain from code; pass `handleSignals: false` to wire signals yourself. New work that arrives while a worker drains queues until its replacement connects, so a worker restarted by a supervisor loses nothing.

## Client

```ts
import { NornsClient } from "norns-sdk";

const client = new NornsClient({ url: "http://localhost:4000", apiKey: process.env.NORNS_API_KEY });

// Fire and forget
const { runId } = await client.sendMessage("support-bot", "Where's my order?");

// Wait for completion
const result = await client.sendMessage("support-bot", "Where's my order?", { wait: true });
console.log(result.output);

// Multi-turn with a conversation key
await client.sendMessage("support-bot", "And the tracking number?", {
  conversationKey: "slack:U01ABC",
  wait: true,
});

// Inspect a run
const run = await client.runs.get(42);
const events = await client.runs.events(42);

// Archive, restore and inspect a subagent (by id or name)
await client.agents.delete("support-bot", { force: true });
await client.agents.restore("support-bot");
const { status } = await client.agents.status("support-bot"); // "stopped" when not running
const runs = await client.agents.runs("support-bot");

// Stream events as they happen
for await (const event of client.stream("support-bot", "Research quantum computing")) {
  if (event.type === "tool_call") console.log("calling", event.data.name);
  if (event.type === "completed") console.log(event.data.output);
}
```

`event.type` narrows `event.data`, so the completed event's `output` is typed. `client.runs.watch(runId)` streams a run that is already going. Both end on `completed`, `error` or `superseded`, and throw `StreamClosedError` if the socket closes first.

`source` labels where a message came from (`"slack"`, `"web"`), and `originRunId` names the run that sent it (pass `ctx.runId` from a tool); both show on the dashboard. `inputPolicy` overrides the agent's own for one message.

Responses are camelCase (`run.agentId`, `run.waitingFor`). Errors are typed: `NornsApiError` carries the status and body, `NotFoundError` is the 404 case, `NornsTimeoutError` is a wait or stream that ran out of time.

## Human-in-the-loop

An agent can call the built-in `ask_human` tool to pause and ask a question. The run parks with status `"waiting"` until someone answers, and survives a restart while parked.

```ts
const result = await client.sendMessage("support-bot", "Book me a table", { wait: true });

if (result.isWaiting) {
  console.log(result.waitingFor?.question); // "7pm or 8pm?"
  await client.runs.reply(result.runId, "7pm");
}
```

`wait` returns as soon as the agent parks: it is waiting on you, so it will not progress on its own. Sending the agent another message answers the question too, which is usually what a chat or Slack client wants; `runs.reply()` targets one specific run. To find parked runs nobody holds a handle to, `client.runs.list({ status: "waiting" })`.

## Outcomes

Record how a run turned out, any time after it. The agent's history tools see outcomes, so it can look up what worked.

```ts
await client.runs.recordOutcome(runId, "performed", { score: 4.5, text: "214 likes", key: `post-${postId}` });
await client.runs.list({ outcome: "performed" }); // or "any", "none"
```

## Run summary, fork, tools and webhooks

```ts
await client.runs.summary(runId);                      // fixed-size account of the run
const fork = await client.runs.fork(runId, 3, { message: "Try the other approach" }); // { runId, agentId, run }

const { tools, meta } = await client.listTools();      // meta explains an empty list
await client.toolsHealth({ days: 30, subagentId: 7 }); // { tools, days, meta }

const hook = await client.createRunWebhook("https://example.com/hook", { events: ["run.completed"] });
hook.secret;                                           // shown once, on create only: store it
await client.updateRunWebhook(hook.id, { enabled: false });
await client.testRunWebhook(hook.id);                  // { status: "delivered" | "rejected" | "unreachable", ... }
await client.listRunWebhooks();
await client.getRunWebhook(hook.id);
await client.deleteRunWebhook(hook.id);
```

## The Agent: definition, pause, spend caps

On the server an app (`"pls"`) is an **Agent**, and each `defineAgent()` is one of its subagents. These calls take the Agent's slug.

```ts
await client.define("pls", [manager, helper], {
  channels: { web: ["manager"] },                // or a list, with connection bindings:
  // channels: [{ name: "slack", connection: "acme-slack", subagent: "manager", match: { dm: true } }],
});
await client.pause("pls");                        // cancels runs under way, holds new messages
await client.resume("pls");                       // delivers what was held
await client.setSpendCaps("pls", { hourlyUsd: 2, dailyUsd: 20 }); // null removes a cap
await client.spend("pls");                        // this hour's and today's spend against the caps
```

`define` pushes the whole definition as the Agent's next version and archives subagents an earlier push declared and this one leaves out. A worker does the same on start with `new NornsWorker({ agents, definition: { agent: "pls", channels } })`. Over a spend cap, the run fails with `budget_exceeded` and the Agent pauses until the hour or day ends. Setting caps needs a key over every Agent.

The Agents themselves (`client.agents` is the subagents):

```ts
const agents = await client.listAgentRecords({ archived: false });
const agent = await client.createAgent({ slug: "pls", name: "pls" }); // only what you pass is sent
await client.getAgentRecord("pls");               // with its subagents
await client.getAgentDefinition("pls");           // latest version; NotFoundError if none yet
await client.listAgentVersions("pls");
await client.deleteAgent("pls", { force: true }); // archives if it ever held a subagent
await client.restoreAgent("pls");                 // { ...agent, restored, skipped }
```

Deleting and restoring need a key over every Agent; a creator key gets a 403 (`NornsApiError`).

### Connectors and connections

```ts
await client.listConnectors();
const c = await client.createConnection({ name: "support", connector: "slack", secrets: { bot_token } });
await client.listConnections();
await client.getConnection(c.id);                       // { ...connection, bindings }
await client.updateConnection(c.id, { enabled: false });
await client.updateConnection(c.id, { agent: null });   // any agent; leave `agent` out to change nothing
await client.listConnectionMessages(c.id, { limit: 20 });
const r = await client.createConnectionRoute(c.id, { subagent: "mgr", match: { dm: true }, conversation: "chat" });
await client.deleteConnectionRoute(c.id, r.id);
await client.deleteConnection(c.id);
```

### OAuth apps and credentials

Secrets (`clientSecret`, `secret`) are write-only: responses carry only `clientSecretSet` / `secretSet`.

```ts
const p = await client.createOAuthProvider({ preset: "github", clientId, clientSecret });
await client.listOAuthProviders();
await client.getOAuthProvider(p.id);
await client.updateOAuthProvider(p.id, { userinfoUrl: null });   // null clears it; leave the key out to keep it
await client.listOAuthGrants();
await client.deleteOAuthGrant(grantId);                          // revoke
await client.deleteOAuthProvider(p.id);

const c = await client.createCredential({ name: "stripe", hosts: ["api.stripe.com"], secret });
await client.listCredentials();
await client.getCredential(c.id);
await client.updateCredential(c.id, { secret: newSecret });      // rotate; nothing can be cleared
await client.deleteCredential(c.id);
```

### Triggers, events and hooks

```ts
const t = await client.createTrigger({ subagentId: 3, name: "digest", message: "Summarise", kind: "schedule", cron: "@daily" });
await client.listTriggers({ subagentId: 3 });
await client.getTrigger(t.id);
await client.updateTrigger(t.id, { enabled: false });
await client.updateTrigger(t.id, { postTo: null });   // null clears it; leave the key out to keep it
const { runId } = await client.fireTrigger(t.id);     // a busy agent is a 409 NornsApiError
await client.sendEvent("deploy.done", { env: "prod" }); // { status, event, fired, skipped }
await client.deleteTrigger(t.id);

const h = await client.createHook({ subagentId: 3, name: "github", signatureType: "github", signingSecret });
await client.listHooks();
await client.getHook(h.id);                            // h.token and h.path come from the server
await client.updateHook(h.id, { messagePath: null }); // null clears it
await client.deleteHook(h.id);
```

### Sessions, keys and workers

```ts
await client.listSessions({ limit: 50, archived: false, subagents: false });
const s = await client.getSession(12);                  // with messages and runs
await client.updateSession(12, { title: "Billing" });  // null clears the title
await client.deleteSession(12);                         // archives; 409 while a run is active
await client.deleteSession(12, { force: true });        // archive anyway
await client.restoreSession(12);

const k = await client.createKey({ name: "ci", scope: { kind: "api", agents: "all" } });
k.token;                                                // shown once; listKeys() never has it
await client.listKeys();
await client.deleteKey("ci");                           // by name
await client.listWorkers();                             // connected workers, not serverless ones
```

Key and worker admin need a key over all agents; any other key gets a 403.

```ts
const r = await client.rotateKey("ci");                 // new token, shown once; the old one stops working

const c = await client.createCreatorKey("bot");         // scope { kind: "api", agents: "created" }
c.token;                                                // shown once, here and on rotate
await client.listCreatorKeys();                         // no tokens
await client.getCreatorKey("bot");                      // with spendCaps and spend per window
await client.updateCreatorKey("bot", { spendCaps: { dailyUsd: 5, hourlyUsd: null } }); // null removes a cap
await client.rotateCreatorKey("bot");
await client.deleteCreatorKey("bot");
```

The creator key calls need a key with `mints_creator_keys` (else a 403), and rotating or deleting a creator key the caller did not mint is a 404.

### Serverless workers and stand-ins

```ts
const w = await client.createServerlessWorker({
  workerId: "edge",
  wakeUrl: "https://edge.example/wake",
  capabilities: ["tools"],
  agents: "all",
});
w.secret;                                              // verifies wake signatures; create response only
await client.listServerlessWorkers();                  // listWorkers() leaves these out
await client.getServerlessWorker(w.id);                // the numeric id, not workerId
await client.updateServerlessWorker(w.id, { enabled: false }); // only given fields are sent
await client.wakeServerlessWorker(w.id);               // { workerId, status: "waking" }: queued only
await client.deleteServerlessWorker(w.id);

const s = await client.standIns("pls", ["github"], { person: "ann" });
s.standIns.github;                                     // "nst_..."; lasts s.expiresIn seconds
```

List recent events (newest first, with deliveries):

```ts
await client.listEvents({ event: "deploy.done", limit: 20 });
```

Serverless worker admin needs a key over all agents; any other key gets a 403.

### Run groups

```ts
const g = await client.createRunGroup("pls", { name: "nightly", budgetUsd: "12.50" });
await client.listRunGroups("pls", { status: "open" });
await client.getRunGroup("pls", g.id);                // with run counts per status and spentUsd
await client.updateRunGroup("pls", g.id, { budgetUsd: null }); // null removes the cap
await client.listRunGroupRuns("pls", g.id, { status: "running", limit: 50 });
await client.closeRunGroup("pls", g.id);
await client.cancelRunGroup("pls", g.id);
```

### Grants and goals

```ts
await client.grant("pls", "other-agent", "support");  // let other-agent ask pls at its "support" door
await client.listGrants("pls");                       // { doors, incoming, outgoing }
await client.revokeGrant("pls", grantId);

const goal = await client.createGoal("pls", { subagent: "growth-daily", title: "Reach 1,000", target: "1,000 followers" });
await client.listGoals("pls", { status: "active" });
await client.getGoal("pls", goal.id);                 // with spend and recent changes
await client.updateGoal("pls", goal.id, { status: "paused" });
await client.goalEntries("pls", goal.id, { kind: "metric", limit: 20 });
await client.decideMilestone("pls", goal.id, milestoneId, true);
```

## Tools

`tool()` takes a [Zod](https://zod.dev) schema for `input`. The JSON Schema the model sees is derived from it, `execute` receives the parsed, typed object, and a call that fails validation is reported back to the model as an error rather than reaching your code.

```ts
const lookupCustomer = tool({
  name: "lookup_customer",
  description: "Look up a customer by email.",
  input: z.object({ email: z.string().email().describe("The customer's email") }),
  execute: async ({ email }) => {
    const customer = await db.customers.findByEmail(email);
    return `Found: ${customer.name} (${customer.plan})`;
  },
});
```

Return a string, or anything JSON-serialisable. Raw JSON Schema works too (`input: { type: "object", ... }`), and `jsonSchema<T>()` from the SDK gives it a type. A tool with no `input` takes nothing.

`execute` gets a second argument with the call's context: `runId`, `agentId`, `taskId`, the `worker`, an `idempotencyKey`, and a `signal` that aborts when the worker gives up on the call (the socket dropped, or a drain hit its deadline). A long tool should pass the signal on.

`ctx.caller` is who the run acts for, stamped by Norns from what it verified (the API key, the channel sender, the trigger, or the parent run): `{ kind: "person", id: "slack-acme:U123", name: "Dana", connection: "slack-acme", channel: "general", shared: true }`. Kinds are `person`, `agent`, `trigger` and `api`. A sub-agent's run is an `agent` caller whose `for` is its parent's caller; `ctx.actingFor` follows it.

Give related tools a `pack` (`tool({ ..., pack: "coding" })`, or `inPack("coding", [a, b])`), and an agent can be offered the whole pack with `packs: ["coding"]`.

### Side effects happen once

Mark side-effecting tools so a call that is dispatched twice only happens once:

```ts
const chargeCard = tool({
  name: "charge_card",
  description: "Charge a credit card.",
  input: z.object({ customerId: z.string(), amount: z.number() }),
  sideEffect: true,
  execute: async ({ customerId, amount }, ctx) => {
    const charge = await stripe.charges.create(
      { customer: customerId, amount: Math.round(amount * 100) },
      { idempotencyKey: ctx.idempotencyKey },
    );
    return `Charged $${amount}: ${charge.id}`;
  },
});
```

Norns names every side-effecting call with a key derived from the run, the step and the tool call id, and re-dispatches the call if the result never reached it. After a crash it has no way to know whether the charge went through. The worker does: it keeps the result against the key and answers the second dispatch from that, flagging it so the run's log records a `tool_duplicate` rather than what looks like a second charge. The memory is on disk (`NORNS_STATE_DIR`, or the system temp dir) and bounded, so it covers the orchestrator restarting and the worker restarting. For a worker that never comes back, pass the key on to a provider that dedupes, as above.

## Agent options

```ts
const agent = defineAgent({
  name: "my-agent",
  model: "claude-sonnet-5",
  systemPrompt: "You are helpful.",
  tools: [search, sendEmail],
  checkpointPolicy: "on_tool_call",  // "every_step", "on_tool_call", "manual"
  contextWindow: 20,
  maxSteps: 50,
  onFailure: "retry_last_step",      // "stop" or "retry_last_step"
  maxTokens: 8192,                   // ceiling on one response
  allowedTools: ["search"],          // offer only these of its tools (default: every tool)
  packs: ["coding"],                 // and every tool in these packs
  builtins: ["ask_human"],           // only these Norns built-ins (default: all)
  subagents: { mode: "disabled" },   // launch_agent / list_agents policy (default: open)
  inputPolicy: "steer",              // "queue" (default), "steer" or "interrupt"
  role: "entry_point",               // pin its role (default: worked out by the server)
  owners: ["person:slack-acme:U123"],
  callerRules: [{ tools: ["gmail_*"], callers: ["owner", "trigger"], shared: false }],
});
```

`maxTokens` is the ceiling on a single response, not on the history. Leave it unset and the worker uses 8192; raise it for an agent whose turns are long, such as one writing a whole file in a single turn. A turn that reaches the ceiling comes back truncated: the run completes, and the `llm_response` event carries `finish_reason: "length"` so a client can say so.

`defineAgent()` checks the combination where it is written: an `allowedTools` name the agent does not have, an unknown built-in, or a bad `subagentConversation`, throws before anything reaches the server.

With `inputPolicy: "steer"`, a message that arrives while a reply is being worked on takes over: that run is marked `superseded`, and a new run answers everything unanswered (messages within `debounceMs`, default 1500, become one run). `"interrupt"` stops the run and starts nothing. `sendMessage(..., { wait: true })` follows a superseded run to the one that took over; several sends can end on the same run, so post each run's answer once, keyed by `runId`.

`owners` and `callerRules` keep tools away from the wrong callers. Above, Gmail tools are for the owner (and schedules) only, never in a shared channel. A refused tool is not offered to the model, and a call to it is denied.

### Several agents, one worker

`agents` takes a list. Every agent is created or updated, and the worker registers the union of their tools. A tool call is dispatched by name, so two *different* tools sharing a name throw before the worker connects; the same tool in several agents is fine.

```ts
const lead = defineAgent({
  name: "lead",
  tools: [readFile, writeFile],
  subagents: { mode: "allowlist", allowedAgents: ["explore"], maxDepth: 1 },
});
const explore = defineAgent({
  name: "explore",
  tools: [readFile],
  allowedTools: ["read_file"],
  subagents: { mode: "disabled" },
  subagentConversation: "per_launch",
});
const worker = new NornsWorker({ agents: [lead, explore] });
```

An agent's `tools` are what the worker serves, not what the agent is offered: Norns offers every tool registered in the tenant unless `allowedTools` narrows it, so set it on any agent that should see less. Norns' built-ins (`ask_human`, `wait`, `launch_agent`, `list_agents`, `inspect_run`, the `history_*` tools and the `schedule` tools) are not in `allowedTools`: every agent gets all of them unless `builtins` names the ones it gets. Give an agent that talks to people other than its owner only what it needs, since `inspect_run` and the history tools read every run of the Agent.

`subagents` governs the last two: `mode` is `"open"`, `"allowlist"` (with `allowedAgents`) or `"disabled"`; `allowListAgents` permits `list_agents`; `maxDepth` bounds nesting. `subagentConversation` applies when the agent is launched by another: `"per_launch"` starts a fresh conversation each time, `"per_parent"` keeps one per parent conversation.

## Examples

- [examples/support-bot.ts](examples/support-bot.ts): a worker with two tools
- [examples/client.ts](examples/client.ts): send, wait, answer a question, stream

Run one with `npx tsx examples/support-bot.ts` after `npm install`.

## Development

```bash
npm install
npm test            # unit tests; set NORNS_URL and NORNS_API_KEY to run the integration tests too
npm run typecheck
npm run lint
npm run build
```

## License

MIT
