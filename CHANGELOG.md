# Changelog

All notable changes to `norns-sdk` are documented in this file.

## [0.7.0] - 2026-12-25

### Added
- `client.createCreatorKey()`, `listCreatorKeys()`, `deleteCreatorKey()`,
  `rotateCreatorKey()` and `rotateKey()` (all by name). The `token` is returned
  only by create and rotate. Creator key calls need a key with
  `mints_creator_keys` (else a 403); `rotateKey()` needs a key over all agents.
- `client.getCreatorKey()` (a minted key with its `spendCaps` and `spend` per
  window; 404 if the caller did not mint it) and `updateCreatorKey()` (sets
  `spendCaps`; a `null` cap is sent as `null` and removes it, an omitted one is
  unchanged; 422 above `minted_daily_cap_usd`).
- `client.listConnectors()`, `createConnection()`, `listConnections()`,
  `getConnection()`, `updateConnection()` (`agent` is sent only when the key is
  present; `null` or `""` means any agent), `deleteConnection()`,
  `listConnectionMessages()`, `createConnectionRoute()` and
  `deleteConnectionRoute()`.
- `client.createOAuthProvider()`, `listOAuthProviders()`, `getOAuthProvider()`,
  `updateOAuthProvider()` (`userinfoUrl` is sent only when the key is present;
  `null` clears it), `deleteOAuthProvider()`, `listOAuthGrants()`,
  `deleteOAuthGrant()`, `createCredential()`, `listCredentials()`,
  `getCredential()`, `updateCredential()` and `deleteCredential()`. Secrets are
  write-only; responses carry `clientSecretSet` / `secretSet`.
- `client.createTrigger()`, `listTriggers()`, `getTrigger()`, `updateTrigger()`
  (`cron`, `event`, `conversationKey`, `fireAt` and `postTo` are sent only when
  the key is present; `null` clears them), `deleteTrigger()`, `fireTrigger()`
  (a busy agent is a 409 `NornsApiError`) and `sendEvent()`.
- `client.createHook()`, `listHooks()`, `getHook()`, `updateHook()`
  (`messagePath` and `conversationKeyPath` are sent only when the key is
  present; `null` clears them) and `deleteHook()`. The server generates the
  token.
- `client.listSessions()`, `getSession()`, `updateSession()` (`title: null`
  clears it), `deleteSession()` (archives; a 409 `NornsApiError` while the
  latest run is active unless `force: true`) and `restoreSession()`.
- `client.createKey()` (the `token` is returned once), `listKeys()`,
  `deleteKey()` (by name) and `listWorkers()` (connected workers; serverless
  ones are not listed). Key and worker admin need a key over all agents, else
  403.
- `client.createServerlessWorker()` (the server-generated `secret` is in the
  create response only; there is no secret option), `listServerlessWorkers()`,
  `getServerlessWorker()`, `updateServerlessWorker()` (only the fields given
  are sent), `deleteServerlessWorker()` and `wakeServerlessWorker()` (202: the
  wake is queued). Ids are the numeric `id`; all need a key over all agents,
  else 403. `client.standIns()` returns short-lived stand-ins for credentials
  used outside a run.
- `client.agents.delete()`, `restore()`, `status()` and `runs()`: archive,
  restore, inspect and list the runs of a subagent.
- `client.listAgentRecords()`, `createAgent()`, `getAgentRecord()`, `deleteAgent()`,
  `restoreAgent()`, `getAgentDefinition()` and `listAgentVersions()`: the
  `/api/v2/agents` operations. `agents.list()`/`agents.get()` still read
  subagents.
- `client.runs.summary()` and `runs.fork()`; `client.listTools()` and
  `toolsHealth()`; `client.createRunWebhook()`, `listRunWebhooks()`,
  `getRunWebhook()`, `updateRunWebhook()`, `deleteRunWebhook()` and
  `testRunWebhook()`.
- `client.grant()`, `listGrants()` and `revokeGrant()`: who may ask an Agent.
- `client.createGoal()`, `listGoals()`, `getGoal()`, `updateGoal()`, `goalEntries()` and
  `decideMilestone()`: goals for subagents.
- `client.listEvents({ event, limit })`: the account's latest events with their deliveries.
- `client.listRunGroups()`, `createRunGroup()`, `getRunGroup()`, `updateRunGroup()`
  (`name`, `budgetUsd` and `metadata` are sent whenever the key is present; `budgetUsd: null`
  removes the cap), `listRunGroupRuns()`, `closeRunGroup()` and `cancelRunGroup()`.

### Changed
- The release workflow now publishes and tags a new version when its bump
  merges to main.
- The response types of `listTools()`, `toolsHealth()` and `runs.fork()` are
  named internally; the public API is unchanged.
- Dev dependency: vite (pulled in by vitest) bumped to 8.3.7
  (GHSA-p4f5-76q4-ffq7).

## [0.6.0] - 2026-12-16

Needs a Norns with these features (norns PRs 118-127). Older servers ignore
the new agent options.

### Added
- `defineAgent()`: `builtins`, `packs`, `owners`, `callerRules`,
  `inputPolicy`, `debounceMs`, `role` and `family`.
- `tool({ pack })` and `inPack()`: tool packs.
- Tool context: `caller` and `actingFor`, who the run acts for as Norns
  verified it.
- `client.define(agent, subagents, { channels })` pushes an Agent's whole
  definition; channels may bind a connection. `NornsWorker({ definition })`
  does it on start.
- `client.pause()`, `resume()`, `spend()` and `setSpendCaps()` on an Agent.
- `client.runs.recordOutcome()`, `runs.outcomes()`, `runs.cancel()`, and
  `runs.list({ outcome })`.
- `sendMessage()`: `source`, `originRunId` and `inputPolicy`.
- `Run`: `supersededByRunId`, `originRunId`, `origin`, `caller`, `outcomes`.

### Changed
- Runs can be `"superseded"`. `sendMessage(..., { wait: true })` follows a
  superseded run to the run that answers; `result.isSuperseded` is an
  interrupted run nothing will answer. Streams end on `superseded`.

## [0.4.1] - 2026-10-23

### Changed
- `runs.list()` sends `status` and `agentId` to the server, which filters
  before applying `limit` (Norns ≥ the `GET /runs` filter change). The page
  is still filtered locally for older servers.

## [0.4.0] - 2026-10-23

### Changed
- `mode` is no longer sent on agent registration and is deprecated on
  `defineAgent()`. Norns never read it: a conversation starts from a
  `conversationKey` on the message, not from the definition.

## [0.3.0] - 2026-10-22

### Added
- A worker holding a scoped key (`nrnw_...`, issued for one gard's worker)
  skips the agent registration on `start()`, since the key cannot reach the
  REST API; the definitions are registered with a tenant key instead.
  `isScopedKey()` is exported.
- `KeyRevokedError`: `worker.stopped` rejects with it when Norns revokes the
  key the worker joined on.

## [0.2.0] - 2026-10-16

### Added
- The worker joins with `features: ["message_cache"]` and keeps the message
  list Norns last sent it per run, so Norns can send later steps as
  `messages_delta` (the change) instead of the whole history. A delta on a
  base the worker no longer holds is answered with `message_cache_miss` and
  Norns resends in full. Older Norns ignores the feature and sends the full
  list as before.

## [0.1.0] - 2026-10-15

### Added
- `NornsWorker`: connects over Phoenix Channels (phoenix.js), registers agents
  and tools, serves `llm_task` and `tool_task`, reconnects and rejoins on its
  own. LLM calls go through the AI SDK, with the provider inferred from the
  model name or supplied via `models`. Gard claims, `registerPort()`, drain on
  SIGTERM/SIGINT or `stop()`, and on-disk idempotency memory for
  side-effecting calls.
- `tool()`: Zod-typed tools. The JSON Schema is derived from the schema,
  `execute` receives the parsed input, and invalid input is reported to the
  model as an error. Raw JSON Schema and `jsonSchema<T>()` work too.
- `defineAgent()`: a checked agent definition with every policy Norns
  supports (`allowedTools`, `subagents`, `subagentConversation`,
  `contextPolicy`, `maxTokens`).
- `NornsClient`: `sendMessage()` with `wait`, `stream()` and `runs.watch()`
  as async iterables of typed events, `runs`, `agents` and `conversations`
  resources, `runs.reply()` for parked runs. camelCase responses and typed
  errors.
