// Shared rules for all work: permissions, time limits, cancellation and history.
import { randomUUID } from "node:crypto";
import {
  checks,
  ensure,
  publicErrorCode,
  ShellKitError,
} from "@shellkit/contracts";

/**
 * Parts shared by one runtime, such as the plan, storage and settings. index.js
 * creates them and passes them to the other files.
 * @typedef {{record:(kind:string,id:string,options:any,work:(scope:any)=>any,settings?:{isolate?:boolean})=>Promise<any>,[key:string]:any}} Runtime
 */

/**
 * Stop unless the caller has every required permission.
 * @param {any} principal - Verified caller.
 * @param {string[]} permissions - Permissions that are all required.
 * @param {string} [agentId] - Agent that needs the same permissions. Only used in the error message.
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
 * Create the error for work that was cancelled or took too long. The caller's
 * own abort message is ignored, because it could contain private text.
 * @param {AbortSignal} signal - Signal that stopped the work.
 * @returns {ShellKitError} Error with a timeout or cancellation code.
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
 * Copy data so that neither side can change it later. Functions and other live
 * objects cannot be copied, so they are refused.
 * @param {any} value - Input, event or result.
 * @param {string} code - Error code to use when copying fails.
 * @param {string} subject - Name of the value for the error message.
 * @returns {any} Independent copy.
 */
export function copyData(value, code, subject) {
  try {
    return structuredClone(value);
  } catch {
    throw new ShellKitError(
      code,
      subject + " must contain only plain data, without functions",
    );
  }
}

/**
 * Stop here if the work was cancelled or ran out of time.
 * @param {AbortSignal} signal - Tells the work to stop after a deadline or cancellation.
 */
export function checkSignal(signal) {
  if (signal.aborted) throw cancellation(signal);
}

/**
 * Run work with a time limit. ShellKit stops waiting at the limit, even if the
 * work ignores the signal and continues in the background.
 * @param {any} parent - Signal from the caller, if there is one.
 * @param {number} ms - Time limit in milliseconds.
 * @param {(signal:AbortSignal)=>any} work - Function to run. It receives the signal.
 * @returns {Promise<any>} Result of the work.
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

// Every other failure code is recorded as failed.
/** @type {Record<string,string>} */
const failureStatuses = {
  PERMISSION_DENIED: "denied",
  EXECUTION_TIMEOUT: "timed_out",
  EXECUTION_CANCELLED: "cancelled",
};

/**
 * Turn anything that was thrown into one ShellKit error. The original error
 * stays in cause.
 * @param {unknown} error - Whatever was thrown.
 * @param {AbortSignal|undefined} signal - Signal from the caller, if there is one.
 * @param {string} subject - Work that failed, such as "tool math.double".
 * @returns {ShellKitError} Error with a stable code.
 */
function normalizeFailure(error, signal, subject) {
  // An aborted operation may throw a provider-specific error while unwinding.
  if (signal?.aborted) return cancellation(signal);
  if (error instanceof ShellKitError && /^[A-Z_]{1,64}$/.test(error.code))
    return error;
  return new ShellKitError(
    "EXECUTION_FAILED",
    subject + " threw an error. See cause",
    { cause: error },
  );
}

/**
 * Create the functions that record all work and wait for it during shutdown.
 * @param {Runtime} env - Shared parts of this runtime, such as the plan, storage and settings.
 * @returns Functions to record, track and wait for work.
 */
export function recorder(env) {
  const { history, now } = env;
  const pending = new Set(),
    active = new Set();

  /**
   * Run one piece of work and save what happened: who, what, when and the
   * result. Inputs, outputs and error texts are never saved, because they can
   * be private.
   * @param {string} kind - Type of work, such as tool or agent.
   * @param {string} id - ID of the block that runs.
   * @param {any} options - Details of this call, such as the caller, agent, IDs and cancellation signal.
   * @param {(scope:any)=>any} work - Function to run.
   * @param {{isolate?:boolean}} [settings] - Set isolate to return a failure instead of throwing it, so other event handlers can continue.
   * @returns {Promise<any>} Result of the work together with its IDs and status.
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

    /** Count how often the handler was really started. */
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
        const failure = normalizeFailure(
          error,
          options.signal,
          kind + " " + id,
        );

        entry.status = failureStatuses[failure.code] ?? "failed";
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
   * Remember unfinished work, so shutdown can wait for it.
   * @template T
   * @param {Promise<T>} run - Promise of the work.
   * @returns {Promise<T>} The same promise.
   */
  function track(run) {
    pending.add(run);
    /** Forget the work once it has finished. */
    const done = () => pending.delete(run);
    run.then(done, done);
    return run;
  }

  return {
    record,
    track,
    /** Wait until all remembered work has finished, including work it started. */
    async drain() {
      while (pending.size) await Promise.allSettled([...pending]);
    },
  };
}
