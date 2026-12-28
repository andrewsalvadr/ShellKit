# Changelog

## Unreleased

### Check your code

These changes can affect a host written for an earlier commit.

- createShellKit rejects unknown settings. Previously a misspelled policy was ignored. Remove any extra keys you pass today.
- The HTTP adapter uses the new code PROVIDER_REJECTED for redirects and permanent 4xx refusals, which tools no longer retry. Unusable 2xx bodies are INVALID_OUTPUT and blocked private addresses are DESTINATION_DENIED. Update code that expected PROVIDER_ERROR.
- Storage failures use the new code STORAGE_ERROR. Asynchronous, unreachable or corrupted storage fails at startup.
- Agent history is separate for each interface and remembers the agent's access. Older conversation keys stay unread. See [storage](docs/storage.md).
- After approval, a keyed call must include the exact approval ID.
- The REST request limit counts failed logins and unknown routes. Invalid API settings fail at startup.
- Names that could never work are refused at registration: tool IDs that start with a dash or underscore or exceed 128 characters, and agent IDs or event types over 121 characters. The agent ID invoke and the event type publish are reserved.
- Schemas with $async are refused at startup.
- Blank knowledge searches, malformed sources and citation links with embedded logins are rejected.
- Error messages have new wording. Codes stay the same unless listed here.

### Added

- defineAIProvider and defineKnowledgeProvider.
- connections() shows which block supplies each need.
- Agents and channels can be switched off in configuration, like modules.
- Event handlers accept optional, so a listener stays inactive when the event's module is absent.
- Schedules accept timeoutMs. A handler that outlives its deadline still blocks later ticks, so runs never overlap.
- Event handlers and schedules can pass idempotency keys to tools.
- Requirements can list method names. An incompatible provider fails with INVALID_CAPABILITY.
- requireIndependentReviewer prevents people from approving their own requests.
- maxHistoryTurns limits remembered chat turns.
- onHistoryError reports a lost execution record. Without it, ShellKit prints one warning.
- trustedProxies gives clients behind a reverse proxy separate request limits.
- Knowledge queries accept a result limit.
- Runnable examples for a custom AI provider, a custom channel, a knowledge provider, SQLite storage and plug-and-play applications.
- Terminology, troubleshooting, architecture and integration guides. Tests check their links, code samples and error codes.

### Improved

- Errors name the block, the wrong field, the missing permission or the next step. EXECUTION_FAILED and PROVIDER_ERROR keep the original error in cause for trusted code. REST replies and history contain only codes.
- History links nested work to its parent, event and pending approval. Tool records include the number of attempts.
- Retries check the policy again and reuse the same input and key within one deadline.
- Finished approval requests are limited by configuration.retention. Rejected and expired keys stay closed.
- Storage adapters may return null for a missing record.
- Registration copies settings, so later edits cannot change another host.
- Closing the API refuses new work at once. Clients have about 30 seconds to send a request.
- Disconnecting from a chat request cancels the agent turn. Direct tools and events continue.
- OpenAPI describes the data of every response and lists all public error codes.
- npm run types removes old declarations first, so packed archives contain only current files.

### Fixed

- An asynchronous schema let invalid data pass, because its promise looked like a passed check.
- Removing a tool or knowledge collection from an agent now also clears its saved chats. Previously the model could still receive earlier answers.
- An agent named invoke or an event named publish needed only the general permission.
- Functions and other live objects in tool input or event data give INVALID_INPUT, and in tool output INVALID_OUTPUT. Previously callers received a raw JavaScript error.
- Losing an execution record no longer turns finished work into a failure.
- Events dispatched with an undefined ID get a new ID. Previously only the first was delivered.
- An event keeps the failures, denials, timeouts and cancellations of its handlers. Cancelling a dispatch stops the remaining handlers.
- Search results are checked against the collection that was authorized.
- A tool no longer runs when no model reply is left to use its result.
- Earlier chat turns are discarded when the effective permissions change.
- Event, history and console errors show only recognized codes. A missing caller always gives PERMISSION_DENIED.
- Concurrent stop calls share one cleanup, and shutdown can interrupt startup between hooks. A failed startup reports its original error together with cleanup failures.
- The HTTP adapter returns null for an empty 2xx reply and rejects a blank token.
- Malformed REST URLs return the standard error shape, and IDs of up to 128 characters are reachable.

## 0.1.0

Initial local framework with explicit registration, capability checks, agent and tool execution, events, schedules, approval review, optional HTTP transport, mock providers, example modules and offline tests. Extension contracts remain early and may change.
