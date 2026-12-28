# Troubleshooting

Read the full error message first. Startup errors name the block and the cause. For the meaning of a code, see [errors](error-handling.md).

```js
try {
  await shell.start();
} catch (error) {
  console.error(error.code, error.message, error.cause);
}
```

## Installation

| What you see                                 | What to do                                                                                                                                                 |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cannot find package '@shellkit/core'         | Run `npm ci` in the repository root. Keep your own file inside the repository, or follow [separate projects](beginner-guide.md#where-do-i-put-my-own-code) |
| Unsupported engine warning                   | Run `nvm use`. ShellKit is tested on the version in .nvmrc                                                                                                 |
| Cannot use import statement outside a module | Add `"type": "module"` to your package.json, or name the file `.mjs`                                                                                       |
| No types in a TypeScript project             | Run `npm run types` before you pack the archives                                                                                                           |
| EPERM while running tests                    | Allow the test process to listen on 127.0.0.1                                                                                                              |

## Startup

| What you see                                                | What to do                                                                           |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| unknown createShellKit setting                              | Check the spelling. Module, agent and channel settings belong inside `configuration` |
| requires records.read, but no adapter or module provides it | Register a provider for that capability                                              |
| but module calculator is disabled                           | Enable the module, or remove the tool from the agent                                 |
| configuration names module x, but it is not registered      | Register it, or delete the setting                                                   |
| no adapter with that ID has a generate() method             | Set aiProvider to the adapter's ID, not to its capability                            |
| Register and validate blocks before start()                 | Move the registration above `start()`                                                |

## Permissions

`PERMISSION_DENIED` names the missing permission. Three causes are common.

- **A direct call** needs `tools.execute` and the tool's own permission.
- **An agent call** needs `agents.invoke` and `agents.<agent ID>` for the caller. The tool's permissions must be on both the caller and the agent.
- **A policy** refuses everything except an exact `true`. A forgotten `return` refuses every call.

## Agents

| What you see                       | What to do                                                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| The model never receives a tool    | Compare allowedTools, the agent's permissions and the caller's permissions                                          |
| PROVIDER_ERROR                     | Look at the cause. If the message says "reply", return `{ type: "final", text }` or `{ type: "tool", tool, input }` |
| ITERATION_LIMIT or TOOL_LIMIT      | The model kept asking for tools. Check that generate reads `results`, then raise the limits if needed               |
| The agent forgets the last message | Send the same conversationId, caller and interface. A change of permissions also clears the thread                  |
| CONVERSATION_BUSY                  | Wait for the first reply before sending the next message in the same thread                                         |

## Events and schedules

| What you see                                     | What to do                                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| The status is duplicate and nothing ran          | This event ID was already used. Send a new ID for a new event                          |
| The status is failed, but dispatch did not throw | Read each entry in `outcomes`. One handler can fail while others succeed               |
| History shows EXECUTION_FAILED without details   | Catch and log the error inside the handler                                             |
| A scheduled task does not run at once            | The first run is after one interval                                                    |
| A scheduled task stopped running                 | An earlier run may still be busy. Set timeoutMs and pass `ctx.signal` to network calls |
| `stop()` never finishes                          | A handler or hook has not finished. Give outside calls a timeout                       |

## Approvals

| What you see                                  | What to do                                                          |
| --------------------------------------------- | ------------------------------------------------------------------- |
| The action was approved, but nothing happened | Approval runs nothing. Send the same call again with the approvalId |
| APPROVAL_MISMATCH                             | Use the same caller, agent, tool, input and key as the first call   |
| An approval disappeared                       | It expired after five minutes, or the process restarted             |

## REST

| Status                              | What to do                                                               |
| ----------------------------------- | ------------------------------------------------------------------------ |
| 401                                 | Send `Authorization: Bearer` with the token you started the server with  |
| 403                                 | Add the missing permission to the principal behind that token            |
| 400                                 | Put the tool's arguments inside `input`                                  |
| 429                                 | The client sent too many requests. Behind a proxy, set trustedProxies    |
| 500                                 | Look at the server's own logs. The response hides the details on purpose |
| Blocked by the browser's CORS check | Add the exact origin to `origins`, without a trailing slash              |

Still stuck? Copy the closest [example](../examples/README.md) and change one thing at a time until it breaks.
