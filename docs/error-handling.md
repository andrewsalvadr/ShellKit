# Errors and execution records

Catch ShellKitError and branch on code. The message explains the problem to a trusted developer. Startup messages name the block and the cause, for example `agent business allows calculator.add, but module calculator is disabled`. Public REST failures return allowlisted codes and a request correlation ID. Ordinary handler exceptions become EXECUTION_FAILED, which REST clients see as INTERNAL_ERROR. Event outcomes, history and the console channel retain only recognized framework error categories. Unrecognized extension codes become EXECUTION_FAILED. Custom transports can use publicErrorCode(error) from @shellkit/contracts to apply the same rule. Trusted JavaScript callers may still receive extension diagnostics. Never put sensitive values in identifiers or custom error codes.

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

| Symptom                                                           | Check                                                                                            |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| INVALID_CONVERSATION                                              | Check the stored thread key and record format before retrying                                    |
| CONVERSATION_BUSY                                                 | Wait for the previous turn in this thread to finish                                              |
| INVALID_CONFIGURATION                                             | Required fields, exact keys, version, schema and interval                                        |
| MISSING_CAPABILITY                                                | Compare the reported consumer with the matrix and adapter capability                             |
| INVALID_CAPABILITY                                                | Check whether the named provider implements the method declared in requires                      |
| MODULE_NOT_FOUND, AGENT_NOT_FOUND or CHANNEL_NOT_FOUND at startup | Configuration names a block that the host did not register                                       |
| DUPLICATE_REGISTRATION                                            | Two blocks share an ID, or two providers supply one capability. The message names them           |
| DEPENDENCY_CYCLE                                                  | Follow the printed path and remove one requirement                                               |
| TOOL_NOT_FOUND                                                    | Disabled module or wrong dotted ID                                                               |
| PERMISSION_DENIED                                                 | Caller, agent, collection and host policy                                                        |
| INVALID_INPUT or INVALID_OUTPUT                                   | Required keys, types, unexpected fields and provider mapping                                     |
| PROVIDER_ERROR                                                    | Temporary failure. Test with a deterministic adapter, then inspect sanitized private diagnostics |
| PROVIDER_REJECTED                                                 | Permanent refusal. Check the credential, path and arguments sent to the provider                 |
| STORAGE_ERROR                                                     | The storage adapter failed. See [storage failures](storage.md) before retrying                   |
| DESTINATION_DENIED                                                | Unknown endpoint name, or a hostname that resolved to a private address                          |
| EXECUTION_TIMEOUT or EXECUTION_CANCELLED                          | Check the downstream receipt before retrying                                                     |
| APPROVAL_REQUIRED                                                 | The keyed proposal is approved. Resubmit with the matching approval ID.                          |
| APPROVAL_MISMATCH                                                 | Reissue exactly the reviewed operation                                                           |
| DUPLICATE_ACTION                                                  | Reconcile the original idempotency key                                                           |

## Retry policy

Tool timeoutMs defaults to 10000. The policy check and all attempts share this deadline. ShellKit checks the host resource policy before each attempt. An expired deadline or revoked policy stops further attempts. Each attempt receives fresh copies of the original arguments, identity and module settings. The injected services remain shared. Only PROVIDER_ERROR retries. PROVIDER_REJECTED and INVALID_OUTPUT never do, because repeating the call cannot help or the provider already accepted it. Retries happen immediately, up to three extra attempts when retries is configured. Writes require explicit idempotent true to enable retries. That flag requires a caller idempotencyKey. Forward the key to the destination on every attempt. Supplied keys block subsequent attempts for the same actor, profile and tool, including failures. This is duplicate suppression, without response replay.

Inspect the attempts field on a tool execution. A pending or denied request before handler entry has zero attempts. One initial call plus two retries has three. The record includes the approvalId when review was requested or consumed. Keys and argument contents are excluded from execution history. See [review and duplicate handling](approvals.md).

Timers cannot interrupt synchronous JavaScript. Handlers, policies and providers must cooperate, abort I/O and settle. A local deadline cannot undo an external side effect.

Call `history(principal)` for newest completed records. Group related work by correlationId. Follow parentExecutionId to the immediate caller, for example from a tool to the agent that requested it. Event work also carries eventId and, when supplied, causationId. Pending operations can include an approvalId. Parent records may already have expired from bounded history. Look for succeeded, failed, denied, timed_out, cancelled, duplicate or awaiting_approval. Running work is tracked internally. Invalid requests rejected before an execution starts may have no record. Payloads, headers, tool results and exception messages are omitted.
