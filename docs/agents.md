# Profiles and orchestration

Start with [multiple-agents.js](../examples/multiple-agents.js). Copy a profile and change id, name, instructions, aiProvider, allowedTools, permissions and knowledgeCollections. Register its provider and every referenced tool before starting. Use an empty tool array for text only. Optional model settings must contain only public model parameters.

Call `invokeAgent(id, message, {principal, conversationId, signal})`. For an agent named helper, the caller needs agents.invoke and agents.helper. Each operation additionally needs the effective grants in [permissions](permissions.md).

## What happens during a turn?

1. ShellKit checks the caller and profile, then loads the thread for this interface, agent, principal and conversation ID. A second simultaneous request to the same stored thread fails with CONVERSATION_BUSY.
2. The provider receives instructions, messages, public model settings and tool definitions filtered by profile and caller. The host policy checks resources once actual arguments exist.
3. Each model request can propose one operation. The executor checks its name, arguments, grants and approval policy. Once the tool budget is exhausted or only the final request remains, the provider receives an empty tool list. A proposal on the last available iteration fails with ITERATION_LIMIT before the operation runs. This leaves room for the model to receive each executed result.
4. The provider receives actual results as `{tool,input,output}` entries. Pending approval ends the turn. Invalid calls and provider failures also stop the loop.
5. Only a completed response adds the user message and assistant reply to history. A failed, cancelled or pending turn adds neither. Approval requires a fresh invocation. The model's final text is still untrusted. Use execution records and downstream receipts to verify actions.

## Choose limits per profile

| Setting under limits | Default | Behavior                                                                                                         |
| -------------------- | ------- | ---------------------------------------------------------------------------------------------------------------- |
| maxToolCalls         | 5       | Maximum executed tool calls per turn. Zero allows text only.                                                     |
| maxIterations        | 8       | Maximum provider requests, including the final response. Allow at least two for a tool call followed by a reply. |
| timeoutMs            | 30000   | Overall turn deadline in milliseconds. Pass an AbortSignal for explicit cancellation.                            |
| maxHistoryTurns      | 10      | Number of previous user and assistant pairs to retain, from 0 to 100. Zero disables thread storage and locking.  |

## Keep interfaces separate

Run `node examples/conversations.js`. The dashboard and inbox reuse the same user, agent and thread ID. The mock remembers each interface's own last message.

```js
await shell.invokeAgent("guide", "What did I ask?", {
  principal,
  conversationScope: "dashboard",
  conversationId: "thread-1",
});
```

The host chooses conversationScope. Omitting it selects the default JavaScript scope. REST uses the fixed host scope `rest`. A trusted JavaScript host can explicitly select that same scope. Each registered channel has a separate namespace, even if the channel ID is rest. Channel and HTTP clients cannot select a host scope in their message bodies. Choose stable, non-sensitive IDs. Keep the mapping between a verified user and their conversation under application control.

Omit conversationId for a one-off request with no stored turns. Each stored thread remembers the access it was created with: the permissions shared by the caller and profile, plus the profile's allowedTools and knowledgeCollections. Their order does not matter. When a later authorized request has different access, ShellKit deletes the previous pairs before calling the model. Restoring the access does not bring them back. ShellKit cannot see changes to document ownership or your own policy, or a change that was undone between two requests. Rotate the thread ID and remove obsolete records when access changes.

See [storage](storage.md) for retention limits and compatibility with older records.
