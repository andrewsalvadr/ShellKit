# Read the code in this order

Open the linked file in each row and search for the named function. Start with a successful call. Then repeat with one permission removed.

| File                                                                           | Who calls it and what happens next                                                                                                                      |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [examples/quick-start.js](../../examples/quick-start.js)                       | The application creates a runtime, registers greeter and executes one operation. This is the host.                                                      |
| [packages/examples/src/basic.js](../../packages/examples/src/basic.js)         | The host imports a manifest. defineModule groups schemas and handlers in a portable file.                                                               |
| [packages/contracts/src/index.js](../../packages/contracts/src/index.js)       | SDK and runtime use fields, validator and ensure. JSDoc describes the same public shapes to editors.                                                    |
| [packages/sdk/src/index.js](../../packages/sdk/src/index.js)                   | Authors and the registry call defineTool, defineModule and defineAgent to catch malformed local definitions.                                            |
| [packages/core/src/index.js](../../packages/core/src/index.js)                 | createShellKit wires the registry, execution services and lifecycle into the public methods that a host calls.                                          |
| [packages/core/src/lifecycle.js](../../packages/core/src/lifecycle.js)         | boot builds the plan. open runs setup hooks and starts channels and timers. stop closes admission, waits for work and releases resources through close. |
| [packages/core/src/definitions.js](../../packages/core/src/definitions.js)     | Registration calls copyModule and copyOperation to separate settings and permissions from shared callbacks.                                             |
| [packages/core/src/catalog.js](../../packages/core/src/catalog.js)             | Registration uses add. build creates lookup tables. visit follows dependencies before adding each consumer. context selects services.                   |
| [packages/core/src/execution.js](../../packages/core/src/execution.js)         | All entry points call record. It links IDs, tracks outstanding work and writes safe metadata. bounded races work against abort.                         |
| [packages/core/src/tools.js](../../packages/core/src/tools.js)                 | Direct calls, tasks and agents use execute. It validates access and schemas. The retry loop checks policy on each attempt.                              |
| [packages/core/src/approvals.js](../../packages/core/src/approvals.js)         | claim links a duplicate key to a review, checks the approved action and stores a marker before the handler starts.                                      |
| [packages/core/src/events.js](../../packages/core/src/events.js)               | dispatch delivers envelopes to handlers. schedule installs ticks. Both pass a restricted context to module callbacks.                                   |
| [packages/core/src/agents.js](../../packages/core/src/agents.js)               | invoke filters the available tools, calls propose to obtain a model decision and routes each requested action through execute.                          |
| [packages/core/src/conversations.js](../../packages/core/src/conversations.js) | turn locks one thread, validates stored pairs and commits a successful reply. threadKey separates host interfaces and channels.                         |
| [packages/testing/src/index.js](../../packages/testing/src/index.js)           | Test hosts inject mockAI and manualClock to control proposals and ticks.                                                                                |
| [packages/examples/src/knowledge.js](../../packages/examples/src/knowledge.js) | The executor calls a handler that checks the collection before and after search.                                                                        |
| [packages/examples/src/reporting.js](../../packages/examples/src/reporting.js) | The host registers one feature with a timer, event and optional service. Read it with [its host](../../examples/event-driven.js).                       |
| [packages/examples/src/index.js](../../packages/examples/src/index.js)         | Hosts import reference profiles and consoleChannel. The channel calls the runtime receive callback.                                                     |
| [packages/http/src/index.js](../../packages/http/src/index.js)                 | A business tool asks httpService for a named request. The adapter checks the route and socket destination.                                              |
| [packages/api/src/index.js](../../packages/api/src/index.js)                   | createApi authenticates at the edge. route wraps public runtime calls and supplies schemas for OpenAPI.                                                 |

For a debugging exercise, follow the executionId and correlationId assertions in [the API test](../../tests/api.test.js). One identifies an individual operation. The other ties related work together.
