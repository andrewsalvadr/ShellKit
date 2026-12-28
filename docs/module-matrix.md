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

| Block            | Host supplies                                                 | Extra grants                         | Removing it affects                           |
| ---------------- | ------------------------------------------------------------- | ------------------------------------ | --------------------------------------------- |
| greeter          | No services                                                   | greeter.use                          | customer profile unless its allowlist changes |
| calculator       | No services                                                   | calculator.execute                   | business profile unless its allowlist changes |
| reporting        | records.read with list(), optional messaging.send with send() | reporting.read or reporting.notify   | Report tools, event and timer                 |
| knowledge.search | knowledge.search with search(input, context)                  | knowledge.search and collection read | Both reference profiles                       |
| customer         | mock-ai, greeter.hello, knowledge.search                      | agents.invoke and agents.customer    | Only routes selecting customer                |
| business         | mock-ai, calculator.add, knowledge.search                     | agents.invoke and agents.business    | Only routes selecting business                |
| console          | Selected agent, fixed principal, input and output             | Same as selected agent               | Terminal input                                |
| welcome example  | config.message string                                         | welcome.read                         | Welcome operation                             |
| finance example  | revenue.read with request()                                   | revenue.read                         | company.revenue and its analyst               |

## Plug out

1. Run `node examples/custom-module.js`. Compare both lists of modules.
2. Find `configuration.modules.calculator.enabled` in the [host](../examples/custom-module.js). The registered manifest remains available to the loader, but its tools disappear when disabled.
3. Keep the welcome module active. Both hosts should print the same greeting.

## Plug in

1. Open [the event host](../examples/event-driven.js). It first tries validation without a data provider.
2. Expect `reporting requires records.read`. This is the missing connection. Register the service by capability and validate again.
3. Run the example. The first provider returns one row and the second returns two. Both hosts record direct, event and timer calls.

## Swap a knowledge provider

Run [the handbook example](../examples/custom-knowledge-provider.js) with `node examples/custom-knowledge-provider.js`. The same tool works with a fixture and a repository that filters drafts by owner. Run `node --test tests/knowledge.test.js` to check that mixed collections are rejected before results reach the model or HTTP client.

## Try a broken replacement

In the [event host](../examples/event-driven.js), temporarily replace the first provider with `{ list: [] }`. Start the example again. The records.read capability exists, but the value of list is an array. Expect INVALID_CAPABILITY before any timers start. Restore `{ list: () => [1] }` and rerun. The report should count one record.

See [method requirements](modules.md) and run `node --test tests/registration.test.js` to check this behavior without editing the example.

## What scales here?

Adding a capability means adding a provider and a registration in the host. The core has no growing switch statement for business features. Registries use maps for lookup. Event dispatch still scans handlers, histories copy a bounded list on write and local duplicate sets grow. Multiple processes need coordinated storage, leases and job ownership before they can safely share work. These examples prove composability only.
