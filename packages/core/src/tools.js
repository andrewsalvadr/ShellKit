// All callers share the same checks. Approval grants cover one immutable proposal.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { checks, ensure, ShellKitError } from "@shellkit/contracts";
import { authorize, bounded, checkSignal } from "./execution.js";

/**
 * Retry transient failures only for definitions that passed the SDK safety check.
 * @param {any} tool - Compiled tool with optional output checker.
 * @param {unknown} args - Validated arguments, copied fresh on each attempt.
 * @param {import('@shellkit/contracts').Context} context - Effective authority.
 * @returns {Promise<{output:unknown}>} Validated copy of the handler result.
 */
async function runHandler(tool, args, context) {
  for (let attempt = 0; ; attempt++) {
    checkSignal(context.signal);
    let output;
    try {
      output = await tool.handler(structuredClone(args), context);
    } catch (error) {
      checkSignal(context.signal);
      if (
        attempt < (tool.retries ?? 0) &&
        error instanceof ShellKitError &&
        error.code === "PROVIDER_ERROR"
      )
        continue;
      throw error;
    }
    checkSignal(context.signal);
    tool.output?.(output, "INVALID_OUTPUT");
    return { output: structuredClone(output) };
  }
}

/**
 * Bind tool execution to this runtime's policy and storage.
 * @param {any} env - Runtime services.
 * @returns Executor and approval operations.
 */
export function toolEngine(env) {
  const { storage, configuration, now } = env;
  const approvals = new Map(),
    inFlight = new Set();
  /**
   * Inspect an action without exposing its raw arguments.
   * @param {any} action - Stored request.
   * @returns {import('@shellkit/contracts').Approval} Public proposal.
   */
  function inspect(action) {
    const { proposal } = action;
    if (
      ["pending", "approved"].includes(proposal.status) &&
      now() >= proposal.expiresAt
    )
      proposal.status = "expired";
    return structuredClone(proposal);
  }
  /**
   * Consume synchronously to prevent two concurrent executions.
   * @param {any} scope - Caller.
   * @param {any} binding - Exact action.
   * @returns {string|undefined} New request ID when waiting.
   */
  function approval(scope, binding) {
    if (scope.approvalId) {
      const action = approvals.get(scope.approvalId);
      ensure(
        action && isDeepStrictEqual(action.binding, binding),
        "APPROVAL_MISMATCH",
      );
      const { status } = inspect(action);
      ensure(status !== "expired", "APPROVAL_EXPIRED");
      ensure(status === "approved", "APPROVAL_INVALID");
      action.proposal.status = "consumed";
      return;
    }
    const id = randomUUID();
    const proposal = {
      id,
      executionId: scope.executionId,
      principalId: binding.principalId,
      agentId: binding.agentId,
      tool: binding.tool,
      arguments: env.summarize
        ? env.summarize(binding.tool, structuredClone(binding.input))
        : "[redacted]",
      createdAt: now(),
      expiresAt: now() + (configuration.approvalMs ?? 300000),
      status: "pending",
    };
    approvals.set(id, { binding: structuredClone(binding), proposal });
    return id;
  }
  /**
   * Validate and run a proposed operation.
   * @param {string} id - Tool.
   * @param {any} input - Untrusted arguments.
   * @param {any} options - Internal scope.
   * @returns {Promise<import('@shellkit/contracts').Result>}
   */
  function execute(id, input, options) {
    const tool = env.plan.tools.get(id);
    const args = structuredClone(input);
    return env.record(
      "tool",
      id,
      { ...options, moduleId: tool?.owner?.id },
      async (scope) => {
        const { principal, agent, idempotencyKey } = scope;
        if (agent) ensure(agent.allowedTools.includes(id), "PERMISSION_DENIED");
        // Check the general grant before revealing whether this ID exists.
        authorize(principal, ["tools.execute"]);
        ensure(tool, "TOOL_NOT_FOUND");
        authorize(principal, tool.requiredPermissions);
        tool.validate(args, "INVALID_INPUT");
        if (env.policy)
          ensure(
            (await env.policy({
              principal: structuredClone(principal),
              agentId: agent?.id,
              tool: id,
              input: structuredClone(args),
            })) === true,
            "PERMISSION_DENIED",
          );
        if (scope.signal) checkSignal(scope.signal);
        if (idempotencyKey !== undefined || tool.idempotent)
          checks.id(idempotencyKey, "INVALID_INPUT");
        const binding = {
          principalId: principal.id,
          agentId: agent?.id,
          tool: id,
          input: args,
          idempotencyKey,
        };
        const key =
          idempotencyKey &&
          JSON.stringify(["tool", principal.id, agent?.id, id, idempotencyKey]);
        if (key)
          ensure(!inFlight.has(key) && !storage.get(key), "DUPLICATE_ACTION");
        if (
          tool.approval ||
          tool.sideEffect !== "read-only" ||
          scope.approvalId
        ) {
          const approvalId = approval(scope, binding);
          if (approvalId) return { status: "awaiting_approval", approvalId };
        }
        if (key) {
          inFlight.add(key);
          storage.set(key, true);
        }
        try {
          return await bounded(
            scope.signal,
            tool.timeoutMs ?? 10000,
            async (signal) => {
              const context = {
                ...env.plan.context(tool),
                principal: structuredClone(principal),
                collections: [...(agent?.knowledgeCollections ?? [])],
                agentId: agent?.id,
                signal,
                correlationId: scope.correlationId,
                idempotencyKey,
              };
              return runHandler(tool, args, context);
            },
          );
        } finally {
          if (key) inFlight.delete(key);
        }
      },
    );
  }
  return {
    execute,
    /**
     * List sanitized proposals for reviewers.
     * @param {import('@shellkit/contracts').Principal} principal - Reviewer.
     */
    listApprovals(principal) {
      authorize(principal, ["approvals.resolve"]);
      return [...approvals.values()].map(inspect);
    },
    /**
     * Change pending status only.
     * @param {string} id - Request.
     * @param {'approve'|'reject'} decision - Explicit choice.
     * @param {import('@shellkit/contracts').Principal} principal - Reviewer.
     */
    resolveApproval(id, decision, principal) {
      authorize(principal, ["approvals.resolve"]);
      const action = approvals.get(id);
      ensure(action, "APPROVAL_NOT_FOUND");
      if (configuration.requireIndependentReviewer) {
        ensure(
          principal.id !== action.binding.principalId,
          "PERMISSION_DENIED",
        );
      }
      ensure(inspect(action).status !== "expired", "APPROVAL_EXPIRED");
      ensure(action.proposal.status === "pending", "APPROVAL_INVALID");
      ensure(["approve", "reject"].includes(decision), "INVALID_INPUT");
      action.proposal.status = decision === "approve" ? "approved" : "rejected";
      action.proposal.reviewerId = principal.id;
      return inspect(action);
    },
  };
}
