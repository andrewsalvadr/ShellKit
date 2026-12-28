// Hold actions until a person decides, and make sure one approval is used only once.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ensure } from "@shellkit/contracts";
import { authorize } from "./execution.js";

/**
 * Keep the actions that wait for a person's decision. The list belongs to one
 * runtime and stays in memory.
 * @param {import('./execution.js').Runtime} env - Shared parts of this runtime, such as the plan, storage and settings.
 * @returns Functions to request, list and decide approvals.
 */
export function approvalQueue(env) {
  const { storage, configuration, retention, now } = env;
  const actions = new Map();
  const requestsByKey = new Map();

  /**
   * Update the status when the time limit has passed. The stored arguments are
   * deleted once they are no longer needed.
   * @param {any} action - One stored approval request.
   * @returns {string} Current status.
   */
  function refresh(action) {
    const { proposal } = action;
    if (
      ["pending", "approved"].includes(proposal.status) &&
      now() >= proposal.expiresAt
    )
      proposal.status = "expired";

    if (["expired", "rejected", "consumed"].includes(proposal.status))
      delete action.binding.input;
    return proposal.status;
  }

  /**
   * Return a copy of a request, so nobody can change the original.
   * @param {any} action - One stored approval request.
   * @returns {import('@shellkit/contracts').Approval} Copy that is safe to show a reviewer.
   */
  function inspect(action) {
    refresh(action);
    return structuredClone(action.proposal);
  }

  /**
   * Remove the oldest finished requests, so a repeating task cannot fill the
   * memory. Rejected and expired requests with a key are kept. Otherwise the
   * same key could ask again.
   */
  function prune() {
    const finished = [...actions].filter(([, action]) => {
      const status = refresh(action);
      return (
        status === "consumed" ||
        (!action.key && ["expired", "rejected"].includes(status))
      );
    });

    const excess = Math.max(0, finished.length - retention);
    for (const [id, { key }] of finished.slice(0, excess)) {
      actions.delete(id);
      if (key) requestsByKey.delete(key);
    }
  }

  /**
   * Store an action that needs approval. The exact arguments are kept
   * privately, and the reviewer sees only a summary.
   * @param {string} executionId - ID of the call that asked for approval.
   * @param {any} binding - Exact caller, agent, tool, arguments and key.
   * @param {string|undefined} key - Optional key that identifies a repeated request.
   * @returns {string} ID of the new approval request.
   */
  function propose(executionId, binding, key) {
    const id = randomUUID();
    const summary = env.summarize
      ? structuredClone(
          env.summarize(binding.tool, structuredClone(binding.input)),
        )
      : "[redacted]";

    const createdAt = now();
    const proposal = {
      id,
      executionId,
      principalId: binding.principalId,
      agentId: binding.agentId,
      tool: binding.tool,
      arguments: summary,
      createdAt,
      expiresAt: createdAt + (configuration.approvalMs ?? 300000),
      status: "pending",
    };

    prune();
    actions.set(id, { binding: structuredClone(binding), proposal, key });
    if (key) requestsByKey.set(key, id);
    return id;
  }

  /**
   * Decide whether a tool may run now. This is where repeated keys are refused
   * and approvals are used up. It contains no await, so two calls cannot use
   * the same approval.
   * @param {import('@shellkit/contracts').Tool} tool - Tool that wants to run.
   * @param {unknown} input - Checked arguments.
   * @param {any} scope - Details of this call, such as the caller, agent, IDs and cancellation signal.
   * @returns {string|undefined} Approval ID while a decision is missing, or undefined when the tool may run.
   */
  function claim(tool, input, scope) {
    const { principal, agent, idempotencyKey, approvalId } = scope;
    const key =
      idempotencyKey &&
      JSON.stringify([
        "tool",
        principal.id,
        agent?.id,
        tool.id,
        idempotencyKey,
      ]);

    if (key) ensure(!storage.get(key), "DUPLICATE_ACTION");
    let action;
    if (tool.approval || tool.sideEffect !== "read-only" || approvalId) {
      const binding = {
        principalId: principal.id,
        agentId: agent?.id,
        tool: tool.id,
        input,
        idempotencyKey,
      };

      const existing = approvalId ?? (key && requestsByKey.get(key));
      if (!existing) return propose(scope.executionId, binding, key);
      action = actions.get(existing);
      ensure(
        action &&
          action.binding.principalId === principal.id &&
          action.binding.agentId === agent?.id &&
          action.binding.tool === tool.id &&
          action.binding.idempotencyKey === idempotencyKey,
        "APPROVAL_MISMATCH",
      );

      const status = refresh(action);
      ensure(status !== "expired", "APPROVAL_EXPIRED");
      ensure(status === "pending" || status === "approved", "APPROVAL_INVALID");
      ensure(
        isDeepStrictEqual(action.binding.input, input),
        "APPROVAL_MISMATCH",
      );

      if (status === "pending" && !approvalId) return existing;
      ensure(status === "approved", "APPROVAL_INVALID");
      ensure(approvalId, "APPROVAL_REQUIRED");
    }

    // If the marker write fails, no handler has run and the review stays approved.
    if (key) storage.set(key, true);
    if (action) {
      action.proposal.status = "consumed";
      delete action.binding.input;
    }
  }

  return {
    claim,
    /**
     * List approval requests for a reviewer.
     * @param {import('@shellkit/contracts').Principal} principal - Caller who needs the approvals.resolve permission.
     */
    listApprovals(principal) {
      authorize(principal, ["approvals.resolve"]);
      return [...actions.values()].map(inspect);
    },

    /**
     * Approve or reject a waiting request. This does not run the action. The
     * original caller must send it again.
     * @param {string} id - Approval ID.
     * @param {'approve'|'reject'} decision - The reviewer's choice.
     * @param {import('@shellkit/contracts').Principal} principal - Caller who needs the approvals.resolve permission.
     */
    resolveApproval(id, decision, principal) {
      authorize(principal, ["approvals.resolve"]);
      const action = actions.get(id);
      ensure(action, "APPROVAL_NOT_FOUND");
      if (configuration.requireIndependentReviewer)
        ensure(
          principal.id !== action.binding.principalId,
          "PERMISSION_DENIED",
        );

      ensure(refresh(action) !== "expired", "APPROVAL_EXPIRED");
      ensure(action.proposal.status === "pending", "APPROVAL_INVALID");
      ensure(["approve", "reject"].includes(decision), "INVALID_INPUT");
      action.proposal.status = decision === "approve" ? "approved" : "rejected";
      action.proposal.reviewerId = principal.id;
      return inspect(action);
    },
  };
}
