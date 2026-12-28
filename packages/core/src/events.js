// Events and schedules enter through the same scoped execution context.
import { randomUUID } from "node:crypto";
import { checks, ensure, publicErrorCode } from "@shellkit/contracts";
import { authorize, checkSignal } from "./execution.js";

/**
 * Keep each handler's outcome, and surface the most actionable status on the event.
 * Duplicate child work counts as skipped when another handler actually ran.
 * @param {{status:string}[]} outcomes - Results in registration order.
 * @returns {string} Overall event status.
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
 * Bind task callbacks to their initiating identity.
 * @param {any} env - Instance services.
 * @param {Function} execute - Authorized executor.
 * @returns Dispatcher and timer installer.
 */
export function automation(env, execute) {
  /**
   * Limit nested actions to this task's scope.
   * @param {any} item - Registered handler.
   * @param {any} scope - Parent record.
   * @returns {object}
   */
  function context(item, scope) {
    return {
      ...env.plan.context(item),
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
      dispatch: (event) =>
        dispatch({ ...event, causationId: scope.eventId }, scope),
    };
  }
  /**
   * Claim each event before the first await.
   * @param {any} event - Untrusted envelope.
   * @param {any} options - Host scope.
   * @returns {Promise<any>}
   */
  async function dispatch(event, options) {
    checks.event(event, "INVALID_INPUT");
    // Hosts often forward an optional upstream ID. Treat undefined like a missing
    // key, otherwise every event without an ID would share one duplicate claim.
    const { id = randomUUID(), source = "host", version = 1, ...rest } = event;
    const envelope = structuredClone({ ...rest, id, source, version });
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
        ensure(definition, "EVENT_NOT_FOUND");
        ensure(definition.version === envelope.version, "INVALID_INPUT");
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
   * Register one non-overlapping interval per task.
   * @param {Function[]} timers - Shutdown callbacks.
   */
  function schedule(timers) {
    for (const task of env.plan.tasks.values()) {
      let busy = false;
      /** Skip missed ticks. Failed calls already have a sanitized record. */
      async function tick() {
        if (busy || !env.running()) return;
        busy = true;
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
              const result = await task.handler(context(task, scope));
              return { status: result?.status, approvalId: result?.approvalId };
            },
          );
        } catch (error) {
          return { status: "failed", error: publicErrorCode(error) };
        } finally {
          busy = false;
        }
      }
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
