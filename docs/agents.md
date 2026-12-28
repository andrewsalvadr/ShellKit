# Profiles and orchestration

Start with [multiple-agents.js](../examples/multiple-agents.js). Copy a profile and change id, name, instructions, aiProvider, allowedTools, permissions and knowledgeCollections. Register its provider and every referenced tool before starting. Use an empty tool array for text only. Optional model settings must contain only public model parameters.

Call `invokeAgent(id, message, {principal, conversationId, signal})`. For an agent named helper, the caller needs agents.invoke and agents.helper. Each operation additionally needs the effective grants in [permissions](permissions.md).

1. Load up to 20 previous user and assistant messages by principal, agent, effective permissions and conversation ID. Without a conversation ID there is no stored history. A second simultaneous request to the same scope fails with CONVERSATION_BUSY.
2. Send instructions, messages, model settings and definitions filtered by profile and caller. The host policy checks resources once actual arguments exist.
3. Accept one normalized proposal per iteration. The executor validates proposed input and grants even if a provider ignores the advertised tools.
4. Return actual results as `{tool,input,output}` entries. Pending actions return immediately. Invalid calls and provider failures end the turn.
5. Store only successful conversation turns. The final text is an untrusted model statement. Use execution records and downstream receipts to verify actions.

Defaults are maxToolCalls 5, maxIterations 8 and timeoutMs 30000 under limits. Each model request costs an iteration, including the final response. Pass an AbortSignal for cancellation. Restrict conversation IDs to your application session and rotate them when resource access changes. The host is responsible for invalidating historical content after access changes.
