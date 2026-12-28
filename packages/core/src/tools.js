// Direct, agent and task calls share authorization, approval, timeout and retry rules.
import { checks, ensure, explain, ShellKitError } from "@shellkit/contracts";
import { authorize, bounded, checkSignal, copyData } from "./execution.js";
import { approvalQueue } from "./approvals.js";

/**
 * Recheck resource access before each attempt. A slow policy must not authorize
 * work after the deadline, even if its promise eventually resolves.
 * @param {any} env - Trusted host policy.
 * @param {string} id - Tool ID.
 * @param {unknown} input - Validated arguments.
 * @param {any} scope - Effective caller grants.
 * @param {AbortSignal} signal - Shared deadline and caller cancellation.
 */
async function checkPolicy(env, id, input, scope, signal) {
  checkSignal(signal);
  const allowed = await env.policy({
    principal: structuredClone(scope.principal),
    agentId: scope.agent?.id,
    tool: id,
    input: structuredClone(input),
  });
  checkSignal(signal);
  ensure(
    allowed === true,
    "PERMISSION_DENIED",
    "the host policy did not return true for " + id,
  );
}

/**
 * Bind tool execution to this runtime's policy and storage.
 * @param {any} env - Runtime services.
 * @returns Executor and approval operations.
 */
export function toolEngine(env) {
  const { claim, listApprovals, resolveApproval } = approvalQueue(env);

  /**
   * Retry only transient failures of SDK-validated tools. Each attempt gets
   * fresh arguments and authority, with the same key and shared deadline.
   * @param {any} tool - Compiled operation.
   * @param {unknown} args - Original validated arguments.
   * @param {any} scope - Private execution details.
   * @param {AbortSignal} signal - Effective cancellation.
   * @returns {Promise<object>} Validated output or pending review.
   */
  async function run(tool, args, scope, signal) {
    for (let attempt = 0; ; attempt++) {
      if (env.policy) await checkPolicy(env, tool.id, args, scope, signal);
      checkSignal(signal);
      if (attempt === 0) {
        const approvalId = claim(tool, args, scope);
        if (approvalId) return { status: "awaiting_approval", approvalId };
      }
      const context = {
        ...env.plan.services.context(tool),
        principal: structuredClone(scope.principal),
        collections: [...(scope.agent?.knowledgeCollections ?? [])],
        agentId: scope.agent?.id,
        signal,
        correlationId: scope.correlationId,
        idempotencyKey: scope.idempotencyKey,
      };
      let output;
      scope.recordAttempt();
      try {
        output = await tool.handler(structuredClone(args), context);
      } catch (error) {
        checkSignal(signal);
        if (
          attempt < (tool.retries ?? 0) &&
          error instanceof ShellKitError &&
          error.code === "PROVIDER_ERROR"
        )
          continue;
        throw error;
      }
      checkSignal(signal);
      tool.output?.(output, "INVALID_OUTPUT");
      return { output: copyData(output, "INVALID_OUTPUT", "tool output") };
    }
  }

  /**
   * Validate and run a proposed operation.
   * @param {string} id - Tool.
   * @param {unknown} input - Untrusted arguments.
   * @param {any} options - Internal scope.
   * @returns {Promise<import('@shellkit/contracts').Result>}
   */
  function execute(id, input, options) {
    const tool = env.plan.tools.get(id);
    // Copy now, so the caller cannot change the input after it was checked.
    const args = copyData(input, "INVALID_INPUT", "tool input");
    return env.record(
      "tool",
      id,
      { ...options, moduleId: tool?.owner?.id },
      async (scope) => {
        const { principal, agent, idempotencyKey, approvalId } = scope;
        if (agent)
          ensure(
            agent.allowedTools.includes(id),
            "PERMISSION_DENIED",
            "agent " + agent.id + " does not list " + id + " in allowedTools",
          );
        authorize(principal, ["tools.execute"], agent?.id);
        ensure(
          tool,
          "TOOL_NOT_FOUND",
          "no enabled module or registerTool call provides " + id,
        );
        authorize(principal, tool.requiredPermissions, agent?.id);
        tool.validate(args, "INVALID_INPUT");
        if (idempotencyKey !== undefined || tool.idempotent)
          explain("idempotencyKey", () =>
            checks.id(idempotencyKey, "INVALID_INPUT"),
          );
        if (approvalId !== undefined) checks.id(approvalId, "INVALID_INPUT");
        return bounded(scope.signal, tool.timeoutMs ?? 10000, (signal) =>
          run(tool, args, scope, signal),
        );
      },
    );
  }
  return { execute, listApprovals, resolveApproval };
}
