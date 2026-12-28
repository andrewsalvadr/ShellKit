# How ShellKit works

Read this before the source. It follows real work through the framework and names the functions involved, so you can find them later.

Think about adding a report to two companies. One keeps records in a file. The other has an API. Both want to count records. The counting goes into a module. Each company supplies its own `records.read` service. The module is the part you can reuse.

## What happens at startup

You call `createShellKit`, register blocks and call `start()`. [lifecycle.js](../../packages/core/src/lifecycle.js) runs these steps in `boot` and `open`.

1. Read the storage and the clock once, so a broken one fails early.
2. Call `buildPlan` in [plan.js](../../packages/core/src/plan.js). The plan is a complete map of the enabled blocks.
3. Run each module's setup hook, in order.
4. Open the channels.
5. Start the timers.

Registration only checks and copies definitions. That is why a mistake in step 2 leaves nothing running.

## How dependencies are resolved

The reporting module says that it needs `records.read` with a `list()` method. `buildPlan` looks for the one block that provides this name.

- No provider stops the startup, unless the requirement is optional.
- Two providers also stop it. Otherwise the registration order would decide where private data goes.
- If the provider is another module, that module is set up first.
- Two modules that need each other are reported as a cycle.

When a handler runs, `context` in [services.js](../../packages/core/src/services.js) hands it only the services it declared.

## How an event becomes work

Someone sends `report.requested`.

1. `dispatch` in [events.js](../../packages/core/src/events.js) checks the sender's permission, the version and the data.
2. It marks the event ID as used. A repeat stops here.
3. It calls each handler that listens to this event, one after another.
4. The handler asks for the tool `reporting.generate` with the sender's identity.
5. `execute` in [tools.js](../../packages/core/src/tools.js) checks the call and runs it.

History then has three linked records: the event, the handler and the tool. A schedule works the same way from step 4, with an identity that you configured. No AI is involved. Run [event-driven.js](../../examples/event-driven.js) to see it.

## How an agent uses a tool

A person asks the analyst for revenue in [existing-business-api.js](../../examples/existing-business-api.js).

1. `invoke` in [agents.js](../../packages/core/src/agents.js) keeps only the permissions that the person and the agent both have.
2. The model receives the message and the tools that those permissions allow.
3. The model replies with a tool name and arguments. This is a suggestion, nothing more.
4. `execute` checks the suggestion exactly like a direct call.
5. The tool calls the company API. Only the adapter knows the password.
6. The checked result goes back to the model, which writes the answer.

So the number comes from the company and the sentence comes from the model. A model can still describe a correct number badly, which is why history keeps its own record.

## How permissions protect data

There are four separate questions, and all must be answered with yes.

- Does the caller have the permission?
- For an agent, does the agent have it too, and is the tool on its list?
- Does your `policy` function allow this exact action, for example for this order?
- For documents, may the caller read this collection?

## How approval works

A tool that changes something does not run on the first call. `claim` in [approvals.js](../../packages/core/src/approvals.js) stores the exact action and returns an approvalId. A reviewer decides. The caller then sends the same action again with that ID. If anything differs, ShellKit refuses it. One approval allows one execution.

## How an outside API connects

The host creates [httpService](../../packages/http/src/index.js) with one address and a list of named requests. A tool can only use those names. It cannot choose an address. The adapter also refuses redirects, private networks and oversized replies.

## What to remember

- The runtime never contains company rules. It connects and checks.
- Everything is in memory unless the host supplies storage.
- One process is one installation. Two processes do not coordinate.

Continue with the [reading order](code-walkthrough.md), then the [design decisions](design-decisions.md).
