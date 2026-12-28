// The only place where tools run. Every kind of call goes through the same checks here.
import { checks, ensure, explain, ShellKitError } from "@shellkit/contracts";
import { authorize, bounded, checkSignal, copyData } from "./execution.js";
import { approvalQueue } from "./approvals.js";

/**
 * Ask the host's own policy whether this exact action is allowed. It runs
 * before every attempt, because access may change between retries. Only an
 * exact true counts as permission.
 * @param {import('./execution.js').Runtime} env - Shared parts of this runtime, such as the plan, storage and settings.
 * @param {string} id - Tool ID.
 * @param {unknown} input - Checked arguments.
 * @param {any} scope - Details of this call, such as the caller, agent, IDs and cancellation signal.
 * @param {AbortSignal} signal - Tells the work to stop after a deadline or cancellation.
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
 * Create the one place where tools run. Direct calls, agents, events and
 * schedules all pass through it, so none of them can skip a check.
 * @param {import('./execution.js').Runtime} env - Shared parts of this runtime, such as the plan, storage and settings.
 * @returns Functions to run tools and handle approvals.
 */
export function toolEngine(env) {
  const { claim, listApprovals, resolveApproval } = approvalQueue(env);

  /**
   * Run the tool's handler and repeat it only after a temporary failure, if
   * the tool allows retries. Each attempt gets a fresh copy of the arguments.
   * @param {any} tool - Tool to run.
   * @param {unknown} args - Checked arguments.
   * @param {any} scope - Details of this call, such as the caller, agent, IDs and cancellation signal.
   * @param {AbortSignal} signal - Tells the work to stop after a deadline or cancellation.
   * @returns {Promise<object>} Checked output, or an approval ID when a person must decide first.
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
   * Check permissions and input, then run the tool. The call is recorded
   * whether it succeeds or fails.
   * @param {string} id - Tool ID.
   * @param {unknown} input - Arguments that have not been checked yet.
   * @param {any} options - Details of this call, such as the caller, agent, IDs and cancellation signal.
   * @returns {Promise<import('@shellkit/contracts').Result>} Status, IDs and output.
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
