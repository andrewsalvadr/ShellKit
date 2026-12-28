# Tool contract

Open [the calculator](../packages/examples/src/basic.js). Use defineTool for a standalone tool or defineModule for a group. Both give editors parameter hints. Stable call shape for 0.1 is `executeTool(id, input, { principal, signal, correlationId, idempotencyKey, approvalId })`. Every call needs principal. Tools marked idempotent also require idempotencyKey.

A tool needs a dotted ID, name, description, inputSchema, requiredPermissions containing at least one grant, sideEffect and handler. Set outputSchema to check the handler result. The fields helper requires every listed property by default and rejects extras. Ajv checks trusted draft-07 schemas without coercing data. Do not accept a caller-supplied schema.

The handler receives a copy of the arguments, effective principal, signal, correlationId, optional agentId and idempotencyKey, authorized profile collection list, module config and declared dependencies. Return plain JSON values. Keep upstream headers, internal fields and credentials out of the result. Context contains no raw runtime.

The executor checks access, input and host policy, checks for duplicates, enforces review and claims the key before invoking the handler. It returns a status, executionId, correlationId and output or approvalId. Failures reject with a ShellKitError. Read [approval rules](approvals.md) and [retry semantics](error-handling.md).
