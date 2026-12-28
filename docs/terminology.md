# Terminology

Short meanings for the words used in these guides. The examples come from this repository.

## The parts

| Word     | Meaning                                                          | Example                                      |
| -------- | ---------------------------------------------------------------- | -------------------------------------------- |
| Host     | Your application. It creates ShellKit and chooses the blocks     | [quick-start.js](../examples/quick-start.js) |
| Runtime  | One running ShellKit instance with its own state                 | The result of `createShellKit()`             |
| Module   | A group of related features that move together                   | reporting                                    |
| Tool     | One operation with checked input                                 | `calculator.add`                             |
| Agent    | A profile that lets a model request certain tools                | business                                     |
| Adapter  | Code that translates one outside service                         | A company API client                         |
| Provider | An adapter that supplies something, such as a model or documents | mockAI                                       |
| Channel  | Code that receives messages and sends replies                    | consoleChannel                               |
| Manifest | The object that describes a module                               | The argument of defineModule                 |

## How parts connect

| Word       | Meaning                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------- |
| Capability | A name for a service, such as `records.read`. One block provides it and others require it         |
| Contract   | The agreed shape of a block or service                                                            |
| Schema     | A description of valid data. ShellKit uses JSON Schema                                            |
| Handler    | The function that does the work of a tool, event or schedule                                      |
| Context    | The second argument of a handler. It holds the caller, services, settings and cancellation signal |
| Lifecycle  | The states from created to stopped                                                                |

## Who may do what

| Word        | Meaning                                                  |
| ----------- | -------------------------------------------------------- |
| Principal   | The verified caller, as an ID and a list of permissions  |
| Permission  | An exact text such as `math.use`. There are no wildcards |
| Policy      | Your function that allows or refuses one exact action    |
| Side effect | What a tool changes, from read-only to destructive       |
| Approval    | A person's decision about one exact action               |

## Running work

| Word            | Meaning                                                                                |
| --------------- | -------------------------------------------------------------------------------------- |
| Event           | A message that says something happened, such as `report.requested`                     |
| Execution       | The record of one piece of work                                                        |
| Correlation ID  | An ID shared by all work that started from one request                                 |
| Idempotency key | An ID you choose for one intended action, so a repeat does not run twice               |
| Retention       | How many finished records are kept                                                     |
| Mock            | A local stand-in with predictable replies                                              |
| RAG             | Retrieval-augmented generation. The model receives relevant passages before it answers |

ShellKit uses "provider" for the role and "adapter" for the code that you register. An AI provider is registered with registerAdapter.
