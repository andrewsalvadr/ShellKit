# Examples

Every file here runs offline from the repository root after `npm ci`. No account or API key is needed. `npm run smoke` runs all of them.

"Simulated" means the file contains a small stand-in for an outside service. It shows how the connection works. It is not a finished integration with any real product.

## Start here

| Run                                  | You learn                                                                                       | Simulated part |
| ------------------------------------ | ----------------------------------------------------------------------------------------------- | -------------- |
| [quick-start.js](quick-start.js)     | Register a module and call its tool                                                             | Nothing        |
| [custom-module.js](custom-module.js) | Write your own tool and module with settings, then switch another module off                    | Nothing        |
| [plug-and-play.js](plug-and-play.js) | Build four applications from the same blocks, replace a provider and read a missing block error | AI and data    |

## Add automation and agents

| Run                                      | You learn                                                   | Simulated part   |
| ---------------------------------------- | ----------------------------------------------------------- | ---------------- |
| [event-driven.js](event-driven.js)       | React to an event, run a timer and fix a missing capability | Clock and data   |
| [multiple-agents.js](multiple-agents.js) | Give two agents different access to knowledge               | AI and documents |
| [conversations.js](conversations.js)     | Keep chat history separate per interface                    | AI               |
| [approvals.js](approvals.js)             | Hold an action until a person approves it                   | Messaging        |
| [retries.js](retries.js)                 | Retry safely with an idempotency key                        | Messaging        |

## Connect your own services

| Run                                                          | You learn                                     | Simulated part       |
| ------------------------------------------------------------ | --------------------------------------------- | -------------------- |
| [existing-business-api.js](existing-business-api.js)         | Read data from a company REST API             | Local company server |
| [custom-ai-provider.js](custom-ai-provider.js)               | Translate a model's format and swap the model | Local model server   |
| [custom-knowledge-provider.js](custom-knowledge-provider.js) | Search your own documents with access rules   | Documents            |
| [custom-channel.js](custom-channel.js)                       | Receive signed messages and reply             | Message inbox        |
| [durable-storage.js](durable-storage.js)                     | Keep records across a restart with SQLite     | AI                   |
| [api.js](api.js)                                             | Offer your tools over REST                    | Nothing              |

The REST example keeps running until you press Ctrl+C. It needs a token that you choose.

```sh
SHELLKIT_TOKEN=local-development-only node examples/api.js
```

## Write your own

Copy the closest example into a new file in this folder and change one thing at a time. The [beginner guide](../docs/beginner-guide.md) explains the words used here. [Errors](../docs/error-handling.md) explains the messages you may see.
