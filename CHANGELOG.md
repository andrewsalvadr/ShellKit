# Changelog

## Unreleased

- createShellKit rejects unknown settings. Previously a misspelled policy was ignored. Remove any extra keys you pass today.
- Added defineAIProvider.
- Errors name the wrong field, the missing permission or the next step. EXECUTION_FAILED and PROVIDER_ERROR keep the original error in cause for trusted code. REST responses and history still contain only codes.
- Added runnable custom AI provider and custom channel examples, and a guide to all examples.
- npm run types removes old declarations first, so packed archives contain only current files. Every package has a description.

- Agents and channels can be switched off in configuration, like modules.
- Event handlers accept optional, so a listener stays inactive when the event's module is absent.
- Added connections() to show which block supplies each need.
- Startup errors name the block, the cause and the unexpected or accepted values. Error codes are unchanged.

- Losing an execution record no longer turns finished work into a failure. Supply onHistoryError to be told. Otherwise ShellKit prints one warning.
- Storage failures use the new STORAGE_ERROR code and hide the original message. Asynchronous, unreachable or corrupted storage fails at startup. Adapters may return null for a missing record.
- Schedules accept timeoutMs. A handler that outlives its deadline still blocks later ticks, so runs never overlap.
- Finished approval requests are limited by configuration.retention. Rejected and expired keys stay closed.
- Added a SQLite storage example that keeps records across a restart.

- Added trustedProxies so clients behind a reverse proxy have separate request limits. Inexact CORS origins and other invalid API settings now fail at startup.
- Closing the API refuses new work immediately instead of after the last open request. Clients have about 30 seconds to send a request.
- Disconnecting from a chat request cancels the agent turn. Direct tools and events continue.
- OpenAPI now describes the data of every response and lists all public error codes. Bearer schemes are case-insensitive.
- The company API example also shows a denied call and rejected input that never reach the company.

- Events dispatched with an undefined ID now get a new ID. Previously only the first was delivered and the rest were reported as duplicates.
- The REST request limit now counts failed logins and unknown routes. An invalid requestsPerMinute fails at startup. Malformed URLs return the standard error envelope and IDs of up to 128 characters are reachable.
- Added PROVIDER_REJECTED. The HTTP adapter uses it for redirects and permanent 4xx refusals, which tools no longer retry. Unusable 2xx bodies are INVALID_OUTPUT and blocked private addresses are DESTINATION_DENIED. Update code that expected PROVIDER_ERROR for these cases.
- The HTTP adapter returns null for an empty 2xx response and rejects blank tokens at configuration time.

- Added defineKnowledgeProvider and a local example that filters documents by owner.
- Bound search results to the originally authorized collection. Queries now accept an optional result limit. Blank searches, malformed sources and citation URLs with embedded logins are rejected.
- Mock knowledge now snapshots and validates fixtures and returns at most 50 matches.

- Keyed retries now reuse a pending review and require the exact approval ID after approval. Event handlers and schedules can pass tool idempotency keys.
- Tool records include attempt counts. Retries recheck policy and reuse the original input and key within one deadline.

- Separated agent history by interface and added maxHistoryTurns. Previous conversation keys stay unread. See [storage compatibility](docs/storage.md).
- Validated stored message pairs and discarded prior turns when effective grants change.
- Prevented tool execution when there is no remaining model iteration for its result.

- Added optional independent approval review, per-request identity snapshots and consistent permission denials for missing callers.
- Restricted event, history and console errors to recognized framework categories.

- Concurrent stop calls share cleanup. Shutdown can interrupt startup between hooks and waits for pending identity lookups.
- Rollback reports the original startup error alongside disposal failures.

- Event results preserve handler failures, denials, timeouts and cancellations. Caller cancellation stops subsequent handlers.
- History links nested work to parent executions, event IDs and pending approvals.

- Module and tool requirements can declare method names. Invalid providers fail during startup with INVALID_CAPABILITY.
- Registration snapshots module and tool settings so later edits cannot alter another host's permissions or schedule identity.

## 0.1.0

Initial local framework with explicit registration, capability checks, agent and tool execution, events, schedules, approval review, optional HTTP transport, mock providers, example modules and offline tests. Extension contracts remain early and may change.
