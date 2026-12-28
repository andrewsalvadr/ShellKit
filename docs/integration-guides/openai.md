# OpenAI

**Status: documentation only.** Read the [shared rules](README.md) first.

| Question           | Answer                                                      |
| ------------------ | ----------------------------------------------------------- |
| What does it do?   | Runs language models that can suggest a function call       |
| Where does it fit? | Behind an agent, as its AI provider                         |
| Extension type     | defineAIProvider, registered with registerAdapter           |
| You need           | An API account with billing and a project API key           |
| Access             | A key limited to one project and only the endpoints you use |
| Environment        | AI_API_KEY and AI_MODEL                                     |

Choose a model in the [official documentation](https://developers.openai.com/api/docs/guides/function-calling/) and confirm that it supports function calling.

## Translate both directions

[custom-ai-provider.js](../../examples/custom-ai-provider.js) already does this for an invented format. These are the parts that change for the [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create).

| ShellKit gives generate | Send                                                                     |
| ----------------------- | ------------------------------------------------------------------------ |
| instructions            | instructions                                                             |
| messages                | input messages with their role                                           |
| tools                   | function tools with name, description and the input schema as parameters |
| results                 | function_call_output items with the matching call_id                     |

| OpenAI returns         | Return to ShellKit                                                   |
| ---------------------- | -------------------------------------------------------------------- |
| Message text           | `{ type: "final", text }`                                            |
| One function_call item | `{ type: "tool", tool, input }`, after parsing its arguments as JSON |
| Anything else          | Throw PROVIDER_ERROR                                                 |

Points that are easy to miss:

- ShellKit tool IDs contain dots. Convert them to a function name the API accepts and keep a map back to the original ID.
- ShellKit accepts one proposal at a time. Set parallel_tool_calls to false.
- The results from ShellKit do not contain a call_id. Keep the response items of the current turn yourself. The `signal` object is the same for every request in one turn, so it can be the key of a WeakMap.
- For reasoning models, send the returned reasoning items back together with the function output.
- Never run a tool inside generate.

## Register it

```js
shell.registerAdapter(defineAIProvider({ id: "openai", generate }));
shell.registerAgent({ ...profile, aiProvider: "openai" });
```

No webhook is involved.

## Safety and errors

Everything in the prompt leaves your server, including tool results and chat history. Decide which data may be sent. Set maxIterations, maxToolCalls and timeoutMs on the agent, and a spending limit in the OpenAI account. Pass `signal` to the request so that a cancelled turn stops waiting.

Every error thrown by generate reaches the caller as PROVIDER_ERROR, with the original in cause. ShellKit does not retry the model call.

## Test it

1. Run your translation against a local server like the one in the example.
2. With a test key, ask for a sum through calculator.add. Compare the answer with the tool record in history.
3. Remove the caller's calculator.execute permission and repeat. The tool should no longer be offered to the model.

## Limitations

There is no streaming, image input or parallel tool use. A model can still describe a correct tool result incorrectly.
