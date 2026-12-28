# Errors and execution records

Every expected failure is a ShellKitError with a code and a message. Branch on the code, because message wording can change. For common mistakes, start with [troubleshooting](troubleshooting.md).

The message explains the problem to a trusted developer. Startup messages name the block and the cause, for example `agent business allows calculator.add, but module calculator is disabled`. Public REST failures return allowlisted codes and a request correlation ID. Ordinary handler exceptions become EXECUTION_FAILED, which REST clients see as INTERNAL_ERROR. Event outcomes, history and the console channel retain only recognized framework error categories. Unrecognized extension codes become EXECUTION_FAILED. Custom transports can use publicErrorCode(error) from @shellkit/contracts to apply the same rule. Trusted JavaScript callers may still receive extension diagnostics. Never put sensitive values in identifiers or custom error codes.

## Find the real cause

Your own process can see more than a client can. Print the message first, then the cause.

```js
try {
  await shell.executeTool("math.double", { value: 2 }, { principal });
} catch (error) {
  console.error(error.code, error.message, error.cause);
}
```

- **PERMISSION_DENIED** names the missing permission. For an agent call it says that both the caller and the agent need it.
- **EXECUTION_FAILED** means a handler threw an ordinary error. The original is in cause.
- **PROVIDER_ERROR** means an AI provider, knowledge provider or HTTP request failed. A thrown error, such as a refused connection, is in cause. If an AI provider returned an unknown reply, the message describes it.

The cause can contain private paths, hosts or customer data. Keep it in trusted logs. Event handlers and scheduled tasks have no caller to receive an error, so history shows only the code. Catch and log errors inside those handlers while you develop them.

## Look up a code

REST shows the status in the last column. A dash means that the code appears only in your own process.

### Startup and setup

| Code                                                   | What to check                                                  | REST |
| ------------------------------------------------------ | -------------------------------------------------------------- | ---- |
| INVALID_CONFIGURATION                                  | The message names the block and the wrong field                | -    |
| MODULE_NOT_FOUND, AGENT_NOT_FOUND or CHANNEL_NOT_FOUND | Configuration names a block that the host did not register     | -    |
| MISSING_CAPABILITY                                     | Register a provider for the service named in the message       | -    |
| INVALID_CAPABILITY                                     | The provider exists, but lacks a method listed in requires     | -    |
| DUPLICATE_REGISTRATION                                 | Two blocks share an ID, or two providers supply one capability | -    |
| DEPENDENCY_CYCLE                                       | Follow the printed path and remove one requirement             | -    |
| REGISTRATION_CLOSED                                    | Register blocks before start()                                 | -    |
| INVALID_STATE                                          | A runtime starts once. Create a new one                        | -    |
| STARTUP_CANCELLED                                      | stop() was called while the runtime was starting               | -    |

### Calling tools, agents and events

| Code                                               | What to check                                                                | REST |
| -------------------------------------------------- | ---------------------------------------------------------------------------- | ---- |
| UNAUTHENTICATED                                    | The login is missing or wrong                                                | 401  |
| PERMISSION_DENIED                                  | The missing permission, the agent's tool list, the collection or your policy | 403  |
| INVALID_INPUT                                      | Required fields, types and unexpected fields                                 | 400  |
| TOOL_NOT_FOUND, AGENT_NOT_FOUND or EVENT_NOT_FOUND | The ID is wrong or its block is switched off                                 | 404  |
| EXECUTION_NOT_FOUND                                | The record never existed or was removed to stay within retention             | 404  |
| NOT_RUNNING                                        | The runtime has not started or is stopping                                   | 503  |
| EVENT_DEPTH                                        | Events started each other more than eight levels deep. Look for a loop       | 500  |
| TOOL_LIMIT or ITERATION_LIMIT                      | The model asked for more tools or replies than the agent's limits allow      | 422  |
| CONVERSATION_BUSY                                  | Wait for the previous reply in this thread                                   | 409  |
| INVALID_CONVERSATION                               | The stored chat record has an unknown format                                 | 500  |

### Approvals and repeated calls

| Code               | What to check                                                             | REST |
| ------------------ | ------------------------------------------------------------------------- | ---- |
| APPROVAL_REQUIRED  | The action is approved. Send it again with the approvalId                 | 409  |
| APPROVAL_MISMATCH  | The caller, agent, tool, input or key differs from the reviewed action    | 409  |
| APPROVAL_INVALID   | The request was already decided or used                                   | 409  |
| APPROVAL_EXPIRED   | Ask for a new review with a new key                                       | 410  |
| APPROVAL_NOT_FOUND | The ID is wrong, or the process restarted                                 | 404  |
| DUPLICATE_ACTION   | This key was already used. Check the destination before you try a new key | 409  |

### Work that failed

| Code                | What to check                                                             | REST |
| ------------------- | ------------------------------------------------------------------------- | ---- |
| EXECUTION_FAILED    | Your handler threw an error. Read cause                                   | 500  |
| PROVIDER_ERROR      | A temporary failure of an outside service. Read cause                     | 502  |
| PROVIDER_REJECTED   | The service refused the request. Check the credential, path and arguments | 502  |
| INVALID_OUTPUT      | The result does not match the schema, or the reply was unusable           | 502  |
| DESTINATION_DENIED  | Unknown endpoint name, or an address on a private network                 | 502  |
| EXECUTION_TIMEOUT   | The deadline passed. The outside service may still finish the work        | 504  |
| EXECUTION_CANCELLED | The caller cancelled. Check the outside service before you repeat a write | 408  |
| STORAGE_ERROR       | The storage adapter failed. See [storage failures](storage.md)            | 503  |

### Only in REST replies

| Code              | Meaning                                                                    | REST |
| ----------------- | -------------------------------------------------------------------------- | ---- |
| NOT_FOUND         | No such route                                                              | 404  |
| TOO_LARGE         | The body is larger than 64 KiB                                             | 413  |
| UNSUPPORTED_MEDIA | Send JSON with the content type application/json                           | 415  |
| RATE_LIMIT        | Too many requests from this address                                        | 429  |
| INTERNAL_ERROR    | Any failure listed with status 500. The server's own error has the details | 500  |

## Retry policy

Tool timeoutMs defaults to 10000. The policy check and all attempts share this deadline. ShellKit checks the host resource policy before each attempt. An expired deadline or revoked policy stops further attempts. Each attempt receives fresh copies of the original arguments, identity and module settings. The injected services remain shared. Only PROVIDER_ERROR retries. PROVIDER_REJECTED and INVALID_OUTPUT never do, because repeating the call cannot help or the provider already accepted it. Retries happen immediately, up to three extra attempts when retries is configured. Writes require explicit idempotent true to enable retries. That flag requires a caller idempotencyKey. Forward the key to the destination on every attempt. Supplied keys block subsequent attempts for the same actor, profile and tool, including failures. This is duplicate suppression, without response replay.

Inspect the attempts field on a tool execution. A pending or denied request before handler entry has zero attempts. One initial call plus two retries has three. The record includes the approvalId when review was requested or consumed. Keys and argument contents are excluded from execution history. See [review and duplicate handling](approvals.md).

Timers cannot interrupt synchronous JavaScript. Handlers, policies and providers must cooperate, abort I/O and settle. A local deadline cannot undo an external side effect.

Call `history(principal)` for newest completed records. Group related work by correlationId. Follow parentExecutionId to the immediate caller, for example from a tool to the agent that requested it. Event work also carries eventId and, when supplied, causationId. Pending operations can include an approvalId. Parent records may already have expired from bounded history. Look for succeeded, failed, denied, timed_out, cancelled, duplicate or awaiting_approval. Running work is tracked internally. Invalid requests rejected before an execution starts may have no record. Payloads, headers, tool results and exception messages are omitted.
