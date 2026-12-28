// Shared execution boundary for tools, agents, events and scheduled work.
import { randomUUID } from "node:crypto";
import {
  checks,
  ensure,
  publicErrorCode,
  ShellKitError,
} from "@shellkit/contracts";

/**
 * Check the host assertion and every grant.
 * @param {any} principal - Trusted identity.
 * @param {string[]} permissions - Required grants.
 * @param {string} [agentId] - Profile that must hold the same grants.
 */
export function authorize(principal, permissions, agentId) {
  checks.principal(principal, "PERMISSION_DENIED");
  const missing = permissions.find((p) => !principal.permissions.includes(p));
  ensure(
    missing === undefined,
    "PERMISSION_DENIED",
    agentId
      ? "permission " +
          missing +
          " must be granted to both the caller and agent " +
          agentId
      : "the caller needs permission " + missing,
  );
}

/**
 * Ignore caller-supplied diagnostic text, including native abort exceptions.
 * @param {AbortSignal} signal - Aborted caller or runtime deadline.
 * @returns {ShellKitError} Safe code for the caller and history.
 */
function cancellation(signal) {
  const timeout =
    signal.reason instanceof ShellKitError &&
    signal.reason.code === "EXECUTION_TIMEOUT";
  return new ShellKitError(
    timeout ? "EXECUTION_TIMEOUT" : "EXECUTION_CANCELLED",
  );
}

/**
 * Stop at an execution boundary after cancellation.
 * @param {AbortSignal} signal - Effective signal.
 */
export function checkSignal(signal) {
  if (signal.aborted) throw cancellation(signal);
}

/**
 * Bound asynchronous work even when a provider ignores cancellation.
 * @param {any} parent - Caller signal.
 * @param {number} ms - Budget.
 * @param {Function} work - Receives effective signal.
 * @returns {Promise<any>}
 */
export async function bounded(parent, ms, work) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new ShellKitError("EXECUTION_TIMEOUT")),
    ms,
  );
  const signal = parent
    ? AbortSignal.any([controller.signal, parent])
    : controller.signal;
  let cancel;
  try {
    checkSignal(signal);
    const abort = new Promise((_, reject) => {
      cancel = () => reject(cancellation(signal));
      signal.addEventListener("abort", cancel, { once: true });
    });
    return await Promise.race([abort, work(signal)]);
  } finally {
    clearTimeout(timer);
    if (cancel) signal.removeEventListener("abort", cancel);
  }
}

/**
 * Create instance-local history and track work for shutdown.
 * @param {any} env - Host services.
 * @returns Execution functions.
 */
export function recorder(env) {
  const { history, now } = env;
  const pending = new Set(),
    active = new Set();
  /**
   * Attach safe metadata only, never handler input, output or exception text.
   * @param {string} kind - Operation type.
   * @param {string} id - Target.
   * @param {any} options - Caller scope.
   * @param {Function} work - Execution body.
   * @param {{isolate?:boolean}} [settings] - Return a recorded failure for independent subscribers.
   * @returns {Promise<any>}
   */
  function record(kind, id, options, work, { isolate = false } = {}) {
    ensure(
      options.nested ? active.has(options.executionId) : env.running(),
      "NOT_RUNNING",
    );
    checks.id(id, "INVALID_INPUT");
    const correlationId = options.correlationId ?? randomUUID();
    checks.id(correlationId, "INVALID_INPUT");
    checks.principal(options.principal, "PERMISSION_DENIED");
    const executionId = randomUUID(),
      start = now();
    const entry = {
      executionId,
      correlationId,
      kind,
      id,
      principalId: options.principal.id,
      parentExecutionId: options.executionId,
      eventId: options.eventId,
      causationId: options.causationId,
      agentId: options.agent?.id,
      moduleId: options.moduleId,
      source: options.source ?? "host",
      startedAt: new Date(start).toISOString(),
      status: "running",
    };
    let attempts = 0;
    /** Count actual handler entries, including attempts that throw or time out. */
    function recordAttempt() {
      attempts++;
      if (options.approvalId)
        Object.assign(entry, { approvalId: options.approvalId });
    }
    active.add(executionId);
    const run = Promise.resolve().then(async () => {
      try {
        if (options.signal) checkSignal(options.signal);
        const result = await work({
          ...options,
          executionId,
          correlationId,
          nested: true,
          recordAttempt,
        });
        ensure(
          [
            undefined,
            "succeeded",
            "failed",
            "duplicate",
            "awaiting_approval",
            "denied",
            "timed_out",
            "cancelled",
          ].includes(result.status),
          "INVALID_OUTPUT",
        );
        entry.status = result.status ?? "succeeded";
        // Store only the review reference. The raw action remains in the approval store.
        if (
          entry.status === "awaiting_approval" &&
          result.approvalId !== undefined
        ) {
          checks.id(result.approvalId, "INVALID_OUTPUT");
          Object.assign(entry, { approvalId: result.approvalId });
        }
        return { ...result, executionId, correlationId, status: entry.status };
      } catch (error) {
        // An aborted operation may throw a provider-specific error while unwinding.
        const failure = options.signal?.aborted
          ? cancellation(options.signal)
          : error instanceof ShellKitError && /^[A-Z_]{1,64}$/.test(error.code)
            ? error
            : new ShellKitError(
                "EXECUTION_FAILED",
                kind + " " + id + " threw an error. See cause",
                { cause: error },
              );
        entry.status =
          {
            PERMISSION_DENIED: "denied",
            EXECUTION_TIMEOUT: "timed_out",
            EXECUTION_CANCELLED: "cancelled",
          }[failure.code] ?? "failed";
        const code = publicErrorCode(failure);
        Object.assign(entry, { error: code });
        if (isolate)
          return {
            executionId,
            correlationId,
            status: entry.status,
            error: code,
          };
        throw failure;
      } finally {
        if (kind === "tool") Object.assign(entry, { attempts });
        active.delete(executionId);
        history.save(() => {
          const end = now();
          return Object.assign(entry, {
            endedAt: new Date(end).toISOString(),
            // System clocks can move backwards when they are corrected.
            durationMs: Math.max(0, end - start),
          });
        });
      }
    });
    return track(run);
  }
  /**
   * Include channel identity lookups as well as recorded work in the drain.
   * @template T
   * @param {Promise<T>} run - In-flight operation.
   * @returns {Promise<T>} The original promise, preserving its result.
   */
  function track(run) {
    pending.add(run);
    const done = () => pending.delete(run);
    run.then(done, done);
    return run;
  }
  return {
    record,
    track,
    /** Wait for nested calls as well as parent operations. */
    async drain() {
      while (pending.size) await Promise.allSettled([...pending]);
    },
  };
}
