# ShellKit

**Build your automation, block by block.**

ShellKit is an open-source, API-first JavaScript framework for building custom AI-powered business automation applications. Bring your own business rules, services and interface. A scheduled report can run with no model, database or web server.

## Status · 0.1.0

Early framework release for local development. Packages are linked through npm workspaces. There is no public npm installation step.

| Working today                                            | Future work                                        |
| -------------------------------------------------------- | -------------------------------------------------- |
| Independent runtimes, tools, agents and access checks    | Production identity and durable workflows          |
| Local events, interval tasks and single-use approvals    | Distributed delivery and recovery                  |
| Mock providers, restricted HTTP and optional Fastify API | Live third-party integrations and business modules |

## The problem

A developer connecting a second application often rebuilds API clients, AI tool calls, permissions, event handling, timers, notifications and execution logs. ShellKit gives these applications a common runtime. The host decides which components to register.

## The LEGO idea

```mermaid
flowchart TD
  C[Communication channels] --> R[Core engine]
  R --> A[Agents]
  A -->|propose| T[Tools]
  M[Modules] -->|declare| T
  R -->|authorize and execute| T
  T --> P[Adapters]
  P --> K[Knowledge providers]
```

```text
Host chooses blocks -> core checks their connections -> host starts work
Module -> supplies tools, handlers and schedules
Agent  -> proposes a tool -> core checks access -> tool uses a service
```

## Who it helps

Developers, integration specialists, freelancers, consultants and internal IT teams can reuse a tested execution path. Their clients can keep existing dashboards, APIs and business databases.

## Possible business configurations

These are design examples for future extensions.

| Host             | Possible blocks                              |
| ---------------- | -------------------------------------------- |
| Marketing agency | Business agent + ad tracker + ROAS + reports |
| Dental clinic    | Customer bot + bookings + knowledge base     |
| E-commerce       | Customer bot + payments + inventory          |
| Small office     | Business agent + email + documents           |

## Architecture

```mermaid
flowchart LR
  App[External application] --> JS[JavaScript API]
  App --> HTTP[Optional Fastify API]
  HTTP --> JS
  JS --> Core[Runtime]
  Core --> Ext[Extension contracts]
  Ext --> Modules[Modules and agents]
  Ext --> Providers[Provider adapters]
  Providers --> Services[External APIs]
```

Both entry points reach the same runtime. The host supplies trusted implementations. The core validates what they require and provides a limited context at execution time.

## Quick start

From the cloned repository with Node 22.22.2 and npm available, run the following. The first two commands use nvm.

```sh
nvm install
nvm use
npm ci
npm start
npm test
```

[Quick start](examples/quick-start.js) prints `Hello, Andrew!`. No paid accounts or API keys are needed. Tests use an ephemeral loopback port.

## Your first module

Save the next three snippets **together**, in order, as `first.mjs` at the repository root. A module groups operations that move together.

```js
import { createShellKit } from "@shellkit/core";
import { defineModule, defineTool } from "@shellkit/sdk";
import { fields } from "@shellkit/contracts";
import { mockAI } from "@shellkit/testing";

const shell = createShellKit();
const makeModule = (tool) =>
  defineModule({ id: "demo", name: "Demo", version: "0.1.0", tools: [tool] });
```

## Your first tool

This operation runs directly or through an agent. A schema rejects missing and extra arguments.

```js
const double = defineTool({
  id: "math.double",
  name: "Double",
  description: "Multiply a number by two",
  inputSchema: fields({ value: { type: "number" } }),
  outputSchema: fields({ result: { type: "number" } }),
  requiredPermissions: ["math.use"],
  sideEffect: "read-only",
  handler: ({ value }) => ({ result: value * 2 }),
});
shell.registerModule(makeModule(double));
```

## Your first agent

The mock requests the tool once and reads the real output. Run `node first.mjs` to see both paths produce 12.

```js
const input = { value: 6 };
shell.registerAdapter(
  mockAI(({ results }) =>
    results.length
      ? { type: "final", text: String(results[0].output.result) }
      : { type: "tool", tool: "math.double", input },
  ),
);
const permissions = ["tools.execute", "math.use"];
shell.registerAgent({
  id: "helper",
  name: "Helper",
  instructions: "Use the doubling tool.",
  aiProvider: "mock-ai",
  allowedTools: ["math.double"],
  permissions,
});
const principal = {
  id: "local",
  permissions: [...permissions, "agents.invoke", "agents.helper"],
};
await shell.start();
console.log((await shell.executeTool(double.id, input, { principal })).output);
console.log(
  (await shell.invokeAgent("helper", "Double six", { principal })).text,
);
await shell.stop();
```

## Connect your own API

Run `node examples/existing-business-api.js`. A temporary company server checks a random bearer token. A direct call and an agent retrieve the same recorded cents. See the [complete walkthrough](docs/integration-guides/custom-rest-api.md).

To connect a model or a message inbox, start from `node examples/custom-ai-provider.js` or `node examples/custom-channel.js`. Both simulate the outside service locally.

## Knowledge base and RAG

Retrieval-augmented generation gives the model reference passages. Use retrieval for a policy and a live tool for an order balance.

```text
Approved documents -> collection -> mock retrieval -> authorized search tool -> model
```

Run `node examples/multiple-agents.js` for a customer restricted to public text and a business profile with additional access. Try [swapping the mock for a local document repository](examples/custom-knowledge-provider.js) with `node examples/custom-knowledge-provider.js`. See the [knowledge guide](docs/knowledge-and-rag.md).

## Event-driven automation

```mermaid
sequenceDiagram
  participant Host
  participant ShellKit
  participant Handler
  participant Tool
  participant History
  Host->>ShellKit: Business event
  ShellKit->>Handler: Validated event
  Handler->>ShellKit: Request tool
  ShellKit->>Tool: Authorized call
  Tool-->>ShellKit: Result
  ShellKit->>History: Record outcome
  ShellKit-->>Handler: Structured result
```

## AI agent tool calling

```mermaid
sequenceDiagram
  User->>Agent: Message
  Agent->>Provider: Allowed tools and history
  Provider-->>Agent: Proposed operation
  Agent->>Authorization: Tool and arguments
  Authorization->>Executor: Validated and approved
  Executor-->>Agent: Actual tool result
  Agent->>Provider: Result
  Provider-->>Agent: Final text
  Agent-->>User: Reply
```

The diagram shows a successful call. Denied or pending work stops before execution. See [approval behavior](docs/approvals.md).

## Try removing a block

Start with `node examples/plug-and-play.js`. It builds four applications from the same blocks, swaps a provider, switches off a module and an agent, and shows the error for a missing connection. The [module matrix](docs/module-matrix.md) lists what each block needs and what stops when you unplug it.

- `node examples/custom-module.js` enables and disables the calculator. Welcome works in both hosts.
- `node examples/event-driven.js` verifies a missing dependency, swaps two record providers and runs an hourly task with a fake clock.
- `node examples/conversations.js` keeps the same user’s dashboard and inbox history separate.
- `node examples/approvals.js` shows a mock notification waiting for review.
- `node examples/durable-storage.js` restarts a host on a local SQLite file and keeps its chat, history and used keys.
- `node examples/retries.js` simulates a lost response and two attempts that produce one mock delivery.

## Workspace packages

| Package             | Responsibility                                                             |
| ------------------- | -------------------------------------------------------------------------- |
| @shellkit/contracts | Shared JSDoc types, JSON Schema checks and errors                          |
| @shellkit/sdk       | Checked module, tool, agent and provider definitions                       |
| @shellkit/core      | Lifecycle, access control and execution                                    |
| @shellkit/api       | Optional authenticated REST transport                                      |
| @shellkit/http      | Fixed-destination JSON client                                              |
| @shellkit/testing   | Deterministic providers, memory storage and clock                          |
| @shellkit/examples  | Greeter, calculator, reporting, knowledge tool, agents and console channel |

## Integrations

| Status                              | Components                                                                                                                                                                       |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Built-in reference                  | In-memory storage, console, REST server, restricted HTTP                                                                                                                         |
| Mock                                | AI, automation, messaging, knowledge and company API                                                                                                                             |
| Documented only                     | [OpenAI](docs/integration-guides/openai.md), [n8n](docs/integration-guides/n8n.md), [Supabase](docs/integration-guides/supabase.md), [Stripe](docs/integration-guides/stripe.md) |
| Planned channels with design guides | [Slack](docs/integration-guides/slack.md), [Telegram](docs/integration-guides/telegram.md), [WhatsApp](docs/integration-guides/whatsapp.md)                                      |

## Documentation

[Examples in order](examples/README.md) · [Beginner guide](docs/beginner-guide.md) · [Architecture](docs/architecture.md) · [Module matrix](docs/module-matrix.md) · [REST and clients](docs/api-reference.md) · [Maintainer walkthrough](docs/maintainer/code-walkthrough.md) · [All guides](docs/index.md)

## Security

Grant callers and agents only their required permissions. Register reviewed code, keep credentials in server-side adapters and review every write. The single-instance examples use volatile state. Mock results provide no assurance about live services. Read [security limitations](SECURITY.md) before connecting company data.

## Testing

`npm run verify` checks lint, formatting, JavaScript types, declarations, a strict TypeScript consumer, tests, examples, links and offline installation of all seven package archives.

## Roadmap

The initial release establishes the runtime. Durable storage, live integrations, advertising analytics, bookings and inventory remain future work. See the [private demo plan](docs/maintainer/portfolio-roadmap.md).

## Contributing

Bring a small module or adapter with an offline example and a denied-access test. See [contribution guidelines](CONTRIBUTING.md).

## License

[MIT](LICENSE)
