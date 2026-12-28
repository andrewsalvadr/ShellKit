// Shared execution boundary for tools, agents, events and scheduled work.
import { randomUUID } from "node:crypto";
import { checks, ensure, ShellKitError } from "@shellkit/contracts";

/**
 * Check the host assertion and every grant.
 * @param {any} principal - Trusted identity.
 * @param {string[]} permissions - Required grants.
 */
export function authorize(principal, permissions) {
  checks.principal(principal, "PERMISSION_DENIED");
  ensure(
    permissions.every((p) => principal.permissions.includes(p)),
    "PERMISSION_DENIED",
  );
}

/**
 * Normalize cancellation independently of caller-provided reasons.
 * @param {AbortSignal} signal - Effective signal.
 */
export function checkSignal(signal) {
  if (signal.aborted)
    throw signal.reason instanceof ShellKitError
      ? signal.reason
      : new ShellKitError("EXECUTION_CANCELLED");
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
      cancel = () =>
        reject(
          signal.reason instanceof ShellKitError
            ? signal.reason
            : new ShellKitError("EXECUTION_CANCELLED"),
        );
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
  const { storage, configuration, now } = env;
  const pending = new Set(),
    active = new Set();
  /**
   * Attach safe metadata only, never handler input, output or exception text.
   * @param {string} kind - Operation type.
   * @param {string} id - Target.
   * @param {any} options - Caller scope.
   * @param {Function} work - Execution body.
   * @returns {Promise<any>}
   */
  function record(kind, id, options, work) {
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
      agentId: options.agent?.id,
      moduleId: options.moduleId,
      source: options.source ?? "host",
      startedAt: new Date(start).toISOString(),
      status: "running",
    };
    active.add(executionId);
    const run = Promise.resolve().then(async () => {
      try {
        if (options.signal) checkSignal(options.signal);
        const result = await work({
          ...options,
          executionId,
          correlationId,
          nested: true,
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
        return { ...result, executionId, correlationId, status: entry.status };
      } catch (error) {
        const failure =
          error instanceof ShellKitError && /^[A-Z_]{1,64}$/.test(error.code)
            ? error
            : new ShellKitError("EXECUTION_FAILED");
        entry.status =
          {
            PERMISSION_DENIED: "denied",
            EXECUTION_TIMEOUT: "timed_out",
            EXECUTION_CANCELLED: "cancelled",
          }[failure.code] ?? "failed";
        Object.assign(entry, { error: failure.code });
        throw failure;
      } finally {
        active.delete(executionId);
        const end = now();
        Object.assign(entry, {
          endedAt: new Date(end).toISOString(),
          durationMs: end - start,
        });
        if (configuration.history !== false)
          storage.set(
            "history",
            [entry, ...(storage.get("history") ?? [])].slice(
              0,
              configuration.retention ?? 500,
            ),
          );
      }
    });
    pending.add(run);
    const done = () => pending.delete(run);
    run.then(done, done);
    return run;
  }
  return {
    record,
    /** Wait for nested calls as well as parent operations. */
    async drain() {
      while (pending.size) await Promise.allSettled([...pending]);
    },
  };
}
