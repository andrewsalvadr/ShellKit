# Architecture

ShellKit is a runtime that your application creates. Your application chooses the blocks. ShellKit connects them, checks every call and records what happened. It contains no business rules of its own.

## The layers

```mermaid
flowchart TD
  Host[Your application] --> API[api: optional REST server]
  Host --> Core[core: runtime]
  API --> Core
  Host --> Blocks[Your modules, agents and adapters]
  Blocks --> SDK[sdk: definition helpers]
  Core --> SDK
  SDK --> Contracts[contracts: shared types and checks]
```

In words: contracts is the bottom layer and imports no other ShellKit package. The SDK uses contracts. Core uses both. The REST package sits on top of core, so a host without a web server never loads it. An arrow never points upwards, and `tests/boundaries.test.js` checks this.

| Package   | May import            | Outside dependency and reason                        |
| --------- | --------------------- | ---------------------------------------------------- |
| contracts | Nothing from ShellKit | Ajv checks data against JSON Schema                  |
| sdk       | contracts             | None                                                 |
| core      | contracts, sdk        | None                                                 |
| http      | contracts             | ipaddr.js recognizes private network addresses       |
| testing   | contracts             | None                                                 |
| examples  | contracts, sdk        | None                                                 |
| api       | contracts, core       | Fastify and its CORS, rate limit and Swagger plugins |

ESLint, Prettier and TypeScript are development tools. ShellKit runs as plain JavaScript without a build step.

## The blocks

| Block   | Its job                                                      | It never                        |
| ------- | ------------------------------------------------------------ | ------------------------------- |
| Module  | Groups tools, events, handlers and schedules for one feature | Reaches into another module     |
| Tool    | Performs one checked operation                               | Runs without a permission check |
| Agent   | Asks a model what to do next                                 | Runs an operation itself        |
| Adapter | Translates one outside service                               | Decides who may use it          |
| Channel | Translates messages and verified senders                     | Contains business rules         |

Blocks find each other through a **capability**, which is a name such as `records.read`. The reporting module asks for that name. Your application decides which adapter provides it.

## From creation to shutdown

1. **Create.** `createShellKit(settings)` checks the settings. Each runtime has its own registries, approvals, timers and records.
2. **Register.** ShellKit checks each definition and copies its settings. Nothing runs yet.
3. **Validate.** `validate()` connects everything and names any missing block. `start()` repeats this check.
4. **Initialize.** Setup hooks run one after another, providers before the modules that need them.
5. **Start.** Channels open, then timers begin. The state becomes `running`.
6. **Work.** Tools, events, agents and schedules are accepted.
7. **Stop.** New work is refused, timers stop, running work finishes, then resources close in reverse order.

If a setup hook fails, ShellKit closes everything it had already opened. To change the registered blocks, build a new runtime. See the [lifecycle states](configuration.md).

## The path of one tool call

Direct calls, agents, event handlers and schedules all use this path. The first failed check ends the call.

| Step | Check                                                             | Error code                              |
| ---- | ----------------------------------------------------------------- | --------------------------------------- |
| 1    | The runtime is running and the caller has a valid identity        | NOT_RUNNING or PERMISSION_DENIED        |
| 2    | An agent call names a tool in allowedTools                        | PERMISSION_DENIED                       |
| 3    | The caller has tools.execute                                      | PERMISSION_DENIED                       |
| 4    | The tool exists                                                   | TOOL_NOT_FOUND                          |
| 5    | The caller has the tool's own permissions                         | PERMISSION_DENIED                       |
| 6    | The input matches the schema                                      | INVALID_INPUT                           |
| 7    | The deadline starts, and the host policy allows this exact action | EXECUTION_TIMEOUT or PERMISSION_DENIED  |
| 8    | The idempotency key is new, and a write has been approved         | DUPLICATE_ACTION, or a pending approval |
| 9    | The handler runs with only the services it declared               | EXECUTION_FAILED or a provider code     |
| 10   | The output matches the schema                                     | INVALID_OUTPUT                          |

ShellKit then records the outcome and returns the result. Required services are not checked here, because startup already did that. For an agent call, "the caller" means the permissions that the person and the agent both have.

## Who is trusted?

Your application, its modules and its adapters are trusted code. Model replies, messages, webhook bodies, search results and HTTP input are not. ShellKit checks untrusted data at the border. It does not isolate trusted code, so review a module before you install it.

The application states who is calling through `principal`. REST clients cannot send one. The server derives it from the login. See [permissions](permissions.md) and [security limits](../SECURITY.md).

## What can change?

The public package exports and the [contract definitions](../packages/contracts/src/index.js) are the supported interface. Everything else is internal. See the [contract version rules](adapters.md#contract-version).
