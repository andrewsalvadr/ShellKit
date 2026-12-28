// Keep review decisions and duplicate claims together so a review can authorize only one execution, including its bounded retries.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ensure } from "@shellkit/contracts";
import { authorize } from "./execution.js";

/**
 * Create a private queue for this host. Only sanitized proposals reach reviewers.
 * @param {any} env - Host clock, storage and review settings.
 * @returns Synchronous review and claim operations.
 */
export function approvalQueue(env) {
  const { storage, configuration, retention, now } = env;
  const actions = new Map();
  const requestsByKey = new Map();

  /**
   * Check expiry on access. Terminal decisions no longer need the raw input.
   * @param {any} action - Internal queue item.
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
   * Copy the current review record so callers cannot change the queue.
   * @param {any} action - Internal queue item.
   * @returns {import('@shellkit/contracts').Approval} Detached review record.
   */
  function inspect(action) {
    refresh(action);
    return structuredClone(action.proposal);
  }

  /**
   * Forget the oldest finished reviews so a repeating task cannot fill memory.
   * Rejected and expired requests with a key stay, because forgetting them
   * would let the same key ask again. A consumed key is blocked by its marker.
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
   * Save the exact arguments separately from the reviewer-facing summary.
   * @param {string} executionId - Original tool execution.
   * @param {any} binding - Actor, profile, tool, arguments and key.
   * @param {string|undefined} key - Optional per-actor, per-tool duplicate key.
   * @returns {string} Pending approval ID.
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
   * Match a pending retry or consume an approved proposal. There is no await
   * between the duplicate check, the synchronous marker write and consumption.
   * @param {import('@shellkit/contracts').Tool} tool - Authorized operation.
   * @param {unknown} input - Validated arguments.
   * @param {any} scope - Trusted invocation details.
   * @returns {string|undefined} Review ID while waiting, undefined when execution may proceed.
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
    /** List sanitized proposals for reviewers. @param {import('@shellkit/contracts').Principal} principal - Reviewer. */
    listApprovals(principal) {
      authorize(principal, ["approvals.resolve"]);
      return [...actions.values()].map(inspect);
    },
    /**
     * Decide a pending proposal without executing it.
     * @param {string} id - Request.
     * @param {'approve'|'reject'} decision - Explicit choice.
     * @param {import('@shellkit/contracts').Principal} principal - Reviewer.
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
