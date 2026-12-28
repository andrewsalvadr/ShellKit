# Can I move this block to another project?

The host is your application. It creates the runtime and chooses which code to trust. The loader checks that every enabled block can get the dependencies it needs. A capability names a connection. Two different providers can fill that connection in different hosts.

```text
Host
 |-- configuration.modules       which registered features run
 |-- registerAdapter             what the host can provide
 |-- registerModule              what the feature needs and exposes
 |-- registerAgent               which operations a profile can request
 |-- validate -> setup -> start  check everything, then accept work
```

## Connection matrix

All tool calls need `tools.execute`. Each row adds its own requirements.

| Block            | Reuse             | Host supplies                                                 | Extra grants                         |
| ---------------- | ----------------- | ------------------------------------------------------------- | ------------------------------------ |
| greeter          | Drop in           | No services                                                   | greeter.use                          |
| calculator       | Drop in           | No services                                                   | calculator.execute                   |
| reporting        | Needs connections | records.read with list(), optional messaging.send with send() | reporting.read or reporting.notify   |
| knowledge.search | Needs connections | knowledge.search with search(input, context)                  | knowledge.search and collection read |
| customer         | Needs connections | mock-ai, greeter.hello, knowledge.search                      | agents.invoke and agents.customer    |
| business         | Needs connections | mock-ai, calculator.add, knowledge.search                     | agents.invoke and agents.business    |
| console          | Needs connections | Selected agent, fixed principal, input and output             | Same as selected agent               |
| welcome example  | Needs settings    | config.message string                                         | welcome.read                         |
| finance example  | Company specific  | revenue.read with request() for its own endpoint              | revenue.read                         |

What the reuse ratings mean:

- **Drop in** works after registration, with nothing else to provide.
- **Needs settings** works once the host supplies its module config.
- **Needs connections** works once the host registers the listed services or blocks.
- **Company specific** shows a pattern to copy. Its endpoint and data belong to one company.

## What happens when you unplug it?

| Remove or switch off   | Stops working                       | Keeps working                                  | Change this too                                              |
| ---------------------- | ----------------------------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| greeter                | greeter.hello                       | Every other block                              | Remove it from the customer allowlist or switch customer off |
| calculator             | calculator.add                      | Every other block                              | Remove it from the business allowlist or switch business off |
| reporting              | Report tools, event and timer       | Its records and messaging adapters             | Nothing                                                      |
| records.read adapter   | reporting cannot start              | Every other block                              | Register another provider or switch reporting off            |
| messaging.send adapter | Report reminders return sent: false | Report counts                                  | Nothing, it is optional                                      |
| knowledge.search       | Reference lookups                   | Every other tool                               | Both reference profiles                                      |
| An agent               | Its conversations                   | Every tool, event and timer                    | Nothing                                                      |
| A channel              | Messages through that channel       | The same agent through other channels and REST | Nothing                                                      |
| The AI adapter         | Agents that name it                 | Direct tools, events and timers                | Switch those agents off or register another provider         |

You do not have to memorize this table. ShellKit checks it at startup and names the block to change. You can also ask a host directly.

```js
const affected = shell
  .connections()
  .filter((item) => item.provider === "calculator" && !item.optional);
```

Each entry has type, id, needs, provider and optional. For the reference assistants this returns `{ type: "agent", id: "business", needs: "calculator.add", provider: "calculator", optional: false }`.

## Which call adds my block?

None of these steps changes ShellKit's own source.

| I want to                                         | Do this in the host                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| Add a business module                             | registerModule                                                            |
| Remove an optional module                         | Delete its registerModule call and its settings                           |
| Switch off a module, agent or channel             | Set enabled to false in configuration                                     |
| Replace a provider                                | Register a different adapter with the same capability                     |
| Add an agent, or limit its tools                  | registerAgent with allowedTools and permissions                           |
| Add one tool                                      | registerTool                                                              |
| Add an event handler or scheduled task            | Put it in a module and call registerModule                                |
| Listen to another module's event if it is present | Set optional to true on the event handler                                 |
| Connect a company REST API                        | registerAdapter with [httpService](integration-guides/custom-rest-api.md) |
| Add a knowledge provider                          | registerAdapter with [defineKnowledgeProvider](knowledge-and-rag.md)      |
| Add a communication channel                       | [registerChannel](channels.md)                                            |

Changes take effect when you build and start a new runtime. ShellKit never downloads code or loads a module from a name in configuration. Configuration can only switch blocks that your host already imported and registered.

## See several applications from one set of blocks

Run `node examples/plug-and-play.js`. The [example](../examples/plug-and-play.js) builds a report timer without AI, swaps its data provider, builds two assistants without reports, and then keeps only the public assistant by changing configuration. It ends with the error you see when an agent still needs a block that was switched off.

## Plug out

1. Run `node examples/custom-module.js`. Compare both lists of modules.
2. Find `configuration.modules.calculator.enabled` in the [host](../examples/custom-module.js). The registered manifest remains available to the loader, but its tools disappear when disabled.
3. Keep the welcome module active. Both hosts should print the same greeting.

## Plug in

1. Open [the event host](../examples/event-driven.js). It first tries validation without a data provider.
2. Expect an error starting with `reporting requires records.read`. This is the missing connection. Register the service by capability and validate again.
3. Run the example. The first provider returns one row and the second returns two. Both hosts record direct, event and timer calls.

## Swap a knowledge provider

Run [the handbook example](../examples/custom-knowledge-provider.js) with `node examples/custom-knowledge-provider.js`. The same tool works with a fixture and a repository that filters drafts by owner. Run `node --test tests/knowledge.test.js` to check that mixed collections are rejected before results reach the model or HTTP client.

## Try a broken replacement

In the [event host](../examples/event-driven.js), temporarily replace the first provider with `{ list: [] }`. Start the example again. The records.read capability exists, but the value of list is an array. Expect INVALID_CAPABILITY before any timers start. Restore `{ list: () => [1] }` and rerun. The report should count one record.

See [method requirements](modules.md) and run `node --test tests/registration.test.js` to check this behavior without editing the example.

## What scales here?

Adding a capability means adding a provider and a registration in the host. The core has no growing switch statement for business features. Registries use maps for lookup. Event dispatch still scans handlers, histories copy a bounded list on write and local duplicate sets grow. Multiple processes need coordinated storage, leases and job ownership before they can safely share work. These examples prove composability only.
