# ShellKit

**Build your automation, block by block.**

ShellKit is an open-source JavaScript framework for business automation, with or without AI. You choose the blocks your business needs. ShellKit connects them, checks who may do what and records what happened.

## Status

**Version 0.1.0 is an early release for learning, prototypes and local development.** It runs in one process. It is not published on npm, and it is not ready for confidential business data.

| Works today                                  | Simulated in the examples | Not built yet                                   |
| -------------------------------------------- | ------------------------- | ----------------------------------------------- |
| Modules, tools, agents, events and schedules | AI models                 | Ready-made integrations such as Slack or Stripe |
| Permissions, approvals and execution history | Messaging and documents   | Running across several servers                  |
| REST API and a restricted HTTP client        | Company systems           | Storage in a network database                   |

## The problem

Every new automation project rebuilds the same parts: API clients, AI tool calls, permissions, event handling, timers and logs. ShellKit provides these once. You write only the rules that belong to the business.

## The LEGO idea

Each feature is a block. A block says what it needs and what it offers. You can add, remove or replace one without changing the framework.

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

In words: a message arrives through a channel. The core gives it to an agent. The agent suggests a tool. The core checks the suggestion and runs the tool, which uses an adapter to reach an outside service. Modules bring the tools.

## Who it helps

- **Developers and freelancers** who build automation for several clients
- **Internal IT teams** that want to connect systems they already have
- **Integration specialists** who want AI to suggest actions without giving it control

Your clients keep their own dashboards, databases and login.

## Possible business configurations

These are design ideas. ShellKit does not include these modules.

| Business         | Possible blocks                              |
| ---------------- | -------------------------------------------- |
| Marketing agency | Business agent + ad tracker + ROAS + reports |
| Dental clinic    | Customer bot + bookings + knowledge base     |
| E-commerce       | Customer bot + payments + inventory          |
| Small office     | Business agent + email + documents           |

See the [four configurations in detail](docs/use-cases/configurations.md).

## Architecture

```mermaid
flowchart LR
  App[Your application] --> JS[JavaScript API]
  App --> HTTP[Optional REST API]
  HTTP --> JS
  JS --> Core[Runtime]
  Core --> Modules[Modules and agents]
  Core --> Providers[Adapters]
  Providers --> Services[Outside services]
```

In words: you can call ShellKit from JavaScript or over REST. Both reach the same runtime and the same checks. The runtime uses the modules, agents and adapters that your application registered. The [architecture guide](docs/architecture.md) lists every check in order.

## Quick start

You need Node 22.22.2. These commands use nvm to select it.

```sh
git clone https://github.com/andrewsalvadr/ShellKit.git
cd ShellKit
nvm install
nvm use
npm ci
npm start
```

[The quick start](examples/quick-start.js) prints `Hello, Andrew!`. It needs no account and no API key. Run `npm test` to run the tests.

## Your first tool

Save the next three code blocks **together**, in this order, as `first.mjs` in the repository root.

A tool is one operation. Its schema refuses missing or extra input.

```js
import { fields } from "@shellkit/contracts";
import { createShellKit } from "@shellkit/core";
import { defineModule, defineTool } from "@shellkit/sdk";
import { mockAI } from "@shellkit/testing";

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
```

## Your first module

A module groups the tools of one feature, so they move to another project together.

```js
const math = defineModule({
  id: "math",
  name: "Math",
  version: "0.1.0",
  tools: [double],
});

const shell = createShellKit();
shell.registerModule(math);
```

## Your first agent

An agent may use only the tools you list. This one uses a simulated model that asks for the tool once and then reads its result.

```js
const permissions = ["tools.execute", "math.use"];
shell.registerAdapter(
  mockAI(({ results }) =>
    results.length
      ? { type: "final", text: String(results[0].output.result) }
      : { type: "tool", tool: "math.double", input: { value: 6 } },
  ),
);
shell.registerAgent({
  id: "helper",
  name: "Helper",
  instructions: "Use the doubling tool.",
  aiProvider: "mock-ai",
  allowedTools: ["math.double"],
  permissions,
});

// The verified person or system that makes the call.
const principal = {
  id: "local",
  permissions: [...permissions, "agents.invoke", "agents.helper"],
};

await shell.start();
const direct = await shell.executeTool(
  "math.double",
  { value: 6 },
  { principal },
);
console.log(direct.output);
const reply = await shell.invokeAgent("helper", "Double six", { principal });
console.log(reply.text);
await shell.stop();
```

Run `node first.mjs`. Both ways give 12. Now remove `"math.use"` and read the error.

## Connect your own API

Run `node examples/existing-business-api.js`. A small local server plays the role of a company system. A direct call and a simulated agent read the same revenue, and two forbidden calls never reach the company. The [walkthrough](docs/integration-guides/custom-rest-api.md) explains how to use your own API instead.

You can connect a model or a message inbox the same way. Start from `node examples/custom-ai-provider.js` or `node examples/custom-channel.js`.

## Knowledge base and RAG

RAG means that a model receives relevant passages before it answers. Use it for text such as a returns policy. Use a normal tool for live facts such as an order balance.

```text
Question -> search tool -> may this caller read this collection? -> passages -> model
```

Run `node examples/multiple-agents.js` to see a customer agent that can read only public text and a business agent that can read more. Run `node examples/custom-knowledge-provider.js` to search your own documents. The included search is a simple text match for examples. See the [knowledge guide](docs/knowledge-and-rag.md).

## Event-driven automation

```mermaid
sequenceDiagram
  participant App as Your application
  participant ShellKit
  participant Handler
  participant Tool
  App->>ShellKit: Something happened
  ShellKit->>Handler: Checked event
  Handler->>ShellKit: Please run this tool
  ShellKit->>Tool: Permitted call
  Tool-->>ShellKit: Result
  ShellKit-->>App: Outcome of each handler
```

In words: your application reports an event, such as a new payment. ShellKit checks it and calls the handlers that listen for it. A handler can ask for tools, and those calls are checked too. Schedules work the same way with a timer. Run `node examples/event-driven.js`. No AI is needed.

## AI agent tool calling

```mermaid
sequenceDiagram
  participant User
  participant ShellKit
  participant Model
  participant Tool
  User->>ShellKit: Message
  ShellKit->>Model: Message and permitted tools
  Model-->>ShellKit: Suggested tool and input
  ShellKit->>ShellKit: Check permission, input and approval
  ShellKit->>Tool: Run
  Tool-->>ShellKit: Checked result
  ShellKit->>Model: Result
  Model-->>ShellKit: Final text
  ShellKit-->>User: Reply
```

In words: the model only suggests. ShellKit decides whether the tool runs, and the tool supplies the facts. A tool that changes something waits for a person first. See [approvals](docs/approvals.md).

## Remove or replace a module

Run `node examples/plug-and-play.js`. It builds four applications from the same blocks, replaces a data source, switches off a module and an agent, and shows the error for a missing block.

| I want to             | I change                                      |
| --------------------- | --------------------------------------------- |
| Remove a feature      | Its registerModule call                       |
| Switch it off for now | `enabled: false` in the configuration         |
| Replace a service     | The adapter that provides the same capability |

The [module matrix](docs/module-matrix.md) shows what each block needs and what stops working without it.

## Workspace packages

| Package             | Job                                                                                |
| ------------------- | ---------------------------------------------------------------------------------- |
| @shellkit/contracts | Shared types, data checks and errors                                               |
| @shellkit/sdk       | Checked definitions for tools, modules, agents and providers                       |
| @shellkit/core      | The runtime                                                                        |
| @shellkit/api       | Optional REST API with login                                                       |
| @shellkit/http      | HTTP client that can only reach fixed addresses                                    |
| @shellkit/testing   | Simulated AI, messaging, documents, storage and clock                              |
| @shellkit/examples  | Greeter, calculator, reporting, knowledge search, two agents and a console channel |

To use them from another project on your computer, follow [these steps](docs/beginner-guide.md#where-do-i-put-my-own-code).

## Integrations

| Status                          | Services                                                                                                                                                                                                                                                                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Included and tested locally     | REST API, restricted HTTP client, console channel, in-memory storage                                                                                                                                                                                                                                                          |
| Runnable example, not a package | SQLite storage, company API, custom model, signed message inbox                                                                                                                                                                                                                                                               |
| Simulated for tests             | AI, messaging, automation and documents                                                                                                                                                                                                                                                                                       |
| Documentation only              | [OpenAI](docs/integration-guides/openai.md), [n8n](docs/integration-guides/n8n.md), [Supabase](docs/integration-guides/supabase.md), [Stripe](docs/integration-guides/stripe.md), [Slack](docs/integration-guides/slack.md), [Telegram](docs/integration-guides/telegram.md), [WhatsApp](docs/integration-guides/whatsapp.md) |

## Documentation

| I want to                     | Read                                                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------------------- |
| Learn step by step            | [Beginner guide](docs/beginner-guide.md) and [examples in order](examples/README.md)           |
| Look up a word                | [Terminology](docs/terminology.md)                                                             |
| Understand the design         | [Architecture](docs/architecture.md) and [how it works](docs/maintainer/how-shellkit-works.md) |
| Fix a problem                 | [Troubleshooting](docs/troubleshooting.md)                                                     |
| Call it from another language | [REST API](docs/api-reference.md)                                                              |
| Find everything else          | [All guides](docs/index.md)                                                                    |

## Security

ShellKit checks permissions, input and output, but it does not isolate the code you install. Give each caller and agent only the permissions it needs. Keep credentials inside adapters on your server. Read the [security limits](SECURITY.md) before you connect real data.

## Testing

`npm run verify` runs everything: code style, types, tests, all examples, documentation checks and an offline installation of the packed packages. It contacts no outside service.

## Roadmap

1. Storage that can wait for a network database
2. First real integrations, each tested against a test account
3. Published packages
4. A private [demo of a virtual company](docs/maintainer/portfolio-roadmap.md)

There are no dates yet.

## Contributing

Small improvements are welcome, especially a module or adapter with an offline example. Start with the [contribution guide](CONTRIBUTING.md).

## License

[MIT](LICENSE)
