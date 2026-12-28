// Run event handlers and scheduled tasks. Both use the same checks as a direct call.
import { randomUUID } from "node:crypto";
import { checks, ensure } from "@shellkit/contracts";
import { authorize, bounded, checkSignal, copyData } from "./execution.js";

/**
 * Combine the results of all handlers into one status. Problems are reported
 * first, so a failure is never hidden by a success.
 * @param {{status:string}[]} outcomes - Result of each handler.
 * @returns {string} Overall status.
 */
function eventStatus(outcomes) {
  const statuses = new Set(outcomes.map((item) => item.status));
  for (const status of [
    "failed",
    "timed_out",
    "cancelled",
    "denied",
    "awaiting_approval",
    "succeeded",
  ]) {
    if (statuses.has(status)) return status;
  }

  return statuses.has("duplicate") ? "duplicate" : "succeeded";
}

/**
 * Create the functions that run events and scheduled tasks.
 * @param {import('./execution.js').Runtime} env - Shared parts of this runtime, such as the plan, storage and settings.
 * @param {Function} execute - Runs a tool with all checks.
 * @returns Functions to send events and start timers.
 */
export function automation(env, execute) {
  /**
   * Build the second argument of a handler. It offers only the caller, the
   * declared services, and safe ways to run tools or send events.
   * @param {any} item - Event handler or scheduled task.
   * @param {any} scope - Details of this call, such as the caller, agent, IDs and cancellation signal.
   * @returns {import('@shellkit/contracts').TaskContext} Context for the handler.
   */
  function context(item, scope) {
    return {
      ...env.plan.services.context(item),
      principal: structuredClone(scope.principal),
      signal: scope.signal ?? new AbortController().signal,
      correlationId: scope.correlationId,
      collections: [],
      // Tasks may choose a duplicate key, never a different principal or approval.
      executeTool: (id, input, options) =>
        execute(id, input, {
          ...scope,
          idempotencyKey: options?.idempotencyKey,
        }),

      /** Send a follow-up event that remembers which event caused it. */
      dispatch: (event) =>
        dispatch({ ...event, causationId: scope.eventId }, scope),
    };
  }

  /**
   * Check an event, mark its ID as used, and run the handlers one after
   * another. A repeated ID is reported as a duplicate and runs nothing.
   * @param {any} event - Event that has not been checked yet.
   * @param {any} options - Verified sender and call details.
   * @returns {Promise<any>} Overall status and the result of each handler.
   */
  async function dispatch(event, options) {
    checks.event(event, "INVALID_INPUT");
    // Hosts often forward an optional upstream ID. Treat undefined like a missing
    // key, otherwise every event without an ID would share one duplicate claim.
    const { id = randomUUID(), source = "host", version = 1, ...rest } = event;
    const envelope = copyData(
      { ...rest, id, source, version },
      "INVALID_INPUT",
      "event",
    );

    checks.event(envelope, "INVALID_INPUT");
    return env.record(
      "event",
      event.type,
      {
        ...options,
        source: envelope.source,
        eventId: envelope.id,
        causationId: envelope.causationId,
      },
      async (scope) => {
        authorize(scope.principal, [
          "events.publish",
          "events." + envelope.type,
        ]);

        const definition = env.plan.events.get(envelope.type);
        ensure(
          definition,
          "EVENT_NOT_FOUND",
          "no enabled module declares event " + envelope.type,
        );

        ensure(
          definition.version === envelope.version,
          "INVALID_INPUT",
          "event " +
            envelope.type +
            " uses version " +
            definition.version +
            ", not " +
            envelope.version,
        );

        definition.validate(envelope.data, "INVALID_INPUT");
        const depth = (scope.depth ?? 0) + 1;
        ensure(depth <= 8, "EVENT_DEPTH");
        const key = JSON.stringify([
          "event",
          scope.principal.id,
          envelope.type,
          envelope.id,
        ]);

        if (env.storage.get(key))
          return { status: "duplicate", eventId: envelope.id };
        env.storage.set(key, true);
        const outcomes = [];
        const message = {
          ...envelope,
          correlationId: scope.correlationId,
          timestamp: new Date(env.now()).toISOString(),
        };

        for (const handler of env.plan.handlers.values()) {
          if (handler.type !== envelope.type) continue;
          const child = {
            ...scope,
            depth,
            moduleId: handler.owner.id,
            source: envelope.type,
          };

          const result = await env.record(
            "handler",
            handler.id,
            child,
            async (current) => {
              const action = await handler.handler(
                structuredClone(message),
                context(handler, current),
              );

              if (current.signal) checkSignal(current.signal);
              return { status: action?.status, approvalId: action?.approvalId };
            },
            { isolate: true },
          );

          // A caller abort applies to the whole dispatch, unlike a local handler failure.
          if (scope.signal) checkSignal(scope.signal);
          outcomes.push({ id: handler.id, ...result });
        }

        return {
          eventId: envelope.id,
          outcomes,
          status: eventStatus(outcomes),
        };
      },
    );
  }

  /**
   * Create the function that a timer calls for one task. If the previous run
   * is still busy, this run is skipped. The same task therefore never runs
   * twice at once.
   * @param {any} task - Scheduled task and its module.
   * @returns {()=>Promise<void>} Function for the timer. It never throws.
   */
  function ticker(task) {
    let busy = false;

    /** Allow the next run. */
    const release = () => {
      busy = false;
    };

    return async function tick() {
      if (busy || !env.running()) return;
      busy = true;
      /** @type {Promise<any>|undefined} */
      let handler;
      let settled = false;

      /**
       * Start the handler and remember when it really finishes.
       * @param {any} scope - Details of this run.
       * @param {AbortSignal} [signal] - Stops the handler at its time limit.
       */
      const start = (scope, signal) => {
        handler = Promise.resolve()
          .then(() => task.handler(context(task, { ...scope, signal })))
          .finally(() => {
            settled = true;
          });

        return handler;
      };

      try {
        await env.record(
          "schedule",
          task.id,
          {
            principal: task.principal,
            moduleId: task.owner.id,
            source: "scheduler",
          },
          async (scope) => {
            authorize(scope.principal, ["schedules.run"]);
            const result = task.timeoutMs
              ? await bounded(undefined, task.timeoutMs, (signal) =>
                  start(scope, signal),
                )
              : await start(scope);

            return { status: result?.status, approvalId: result?.approvalId };
          },
        );
      } catch {
        // The execution record already holds the safe failure code.
      } finally {
        if (handler && !settled) handler.then(release, release);
        else release();
      }
    };
  }

  /**
   * Start one timer for each scheduled task.
   * @param {Function[]} timers - Receives a function that stops each timer.
   */
  function schedule(timers) {
    for (const task of env.plan.tasks.values()) {
      const tick = ticker(task);
      if (env.clock) {
        const cancel = env.clock.every(task.intervalMs, tick);
        ensure(
          typeof cancel === "function",
          "INVALID_CONFIGURATION",
          "clock.every must return a cancellation function",
        );

        timers.push(cancel);
      } else {
        const timer = setInterval(tick, task.intervalMs);
        timers.push(() => clearInterval(timer));
      }
    }
  }

  return { schedule, dispatch };
}
