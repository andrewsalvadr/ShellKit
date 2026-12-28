// One owner coordinates startup, rollback and shutdown for a single runtime.
import { ensure } from "@shellkit/contracts";

/**
 * Attempt every release in reverse acquisition order, even after errors.
 * @param {Function[]} stack - Registered release callbacks.
 * @param {unknown[]} errors - Failures collected for the host.
 */
async function release(stack, errors) {
  while (stack.length) {
    const dispose = stack.pop();
    try {
      await dispose?.();
    } catch (error) {
      errors.push(error);
    }
  }
}

/**
 * Bind lifecycle transitions to the instance's catalog and execution services.
 * @param {any} env - Private instance state.
 * @param {ReturnType<import('./catalog.js').catalog>} registry - Trusted declarations.
 * @param {Function} invoke - Authorized agent entry point.
 * @param {Function} schedule - Installs timers after setup.
 * @returns Lifecycle methods and registration guards.
 */
export function lifecycle(env, registry, invoke, schedule) {
  let state = "created";
  /** @type {Function[]} */
  const cleanup = [];
  /** @type {Function[]} */
  const timers = [];
  /** @type {Promise<void>|undefined} */
  let opening;
  /** @type {Promise<void>|undefined} */
  let shutdown;

  /** Prevent registration after the first successful validation for setup. */
  function mutable() {
    ensure(
      state === "created",
      "REGISTRATION_CLOSED",
      "the runtime is " +
        state +
        ". Register and validate blocks before start()",
    );
  }

  /** Observe shutdown between hooks without tearing down resources in use. */
  function checkStartup() {
    ensure(state !== "stopping", "STARTUP_CANCELLED");
  }

  /**
   * Track authentication as part of an incoming message. A lookup finishing
   * during shutdown cannot start a new turn against a closing provider.
   * @param {import('@shellkit/contracts').Channel} channel - Trusted transport.
   * @param {import('@shellkit/contracts').Inbound} request - Normalized message.
   * @returns {Promise<any>} Agent reply.
   */
  async function receive(
    channel,
    { agentId, message, externalId, conversationId },
  ) {
    ensure(env.running(), "NOT_RUNNING");
    const principal = await env.track(
      Promise.resolve().then(() => channel.identify(externalId)),
    );
    ensure(env.running(), "NOT_RUNNING");
    ensure(principal, "PERMISSION_DENIED");
    return invoke(agentId, message, {
      principal: structuredClone(principal),
      conversationId,
      source: channel.id,
    });
  }

  /**
   * Acquire in dependency order. Register disposal before calling a hook
   * because the hook may throw after acquiring only part of its resources.
   * @param {boolean} activate - Also start channels and timers.
   */
  async function open(activate) {
    checkStartup();
    if (state === "initializing") {
      const plan = env.plan;
      for (const module of plan.order) {
        cleanup.push(() => module.dispose?.());
        const provided = await module.setup?.(plan.services.context(module));
        checkStartup();
        for (const key of module.provides ?? []) {
          plan.services.bind(
            key,
            provided && Object.hasOwn(provided, key) ? provided[key] : true,
          );
        }
      }
      state = "initialized";
    }
    if (!activate) return;
    state = "starting";
    for (const channel of env.plan.channels.values()) {
      cleanup.push(() => channel.dispose?.());
      await channel.setup((request) => receive(channel, request));
      checkStartup();
    }
    schedule(timers);
    checkStartup();
    state = "running";
  }

  /** Wait for the current hook, close timers, drain work, then release providers. */
  async function close() {
    // Startup reports its own error. Only wait for the hook here to avoid
    // waiting on the rollback that calls stop() in the first place.
    if (opening) await Promise.allSettled([opening]);
    const errors = [];
    await release(timers, errors);
    await env.drain();
    await release(cleanup, errors);
    state = "stopped";
    if (errors.length) throw new AggregateError(errors, "Cleanup failed");
  }

  /** Close admission immediately and share the same cleanup across concurrent callers. */
  async function stop() {
    if (state === "stopped") return;
    state = "stopping";
    shutdown ??= Promise.resolve().then(close);
    return shutdown;
  }

  /**
   * Leave validation failures correctable, but roll back all acquired resources
   * after any hook failure. Keep the original cause if rollback also fails.
   * @param {boolean} activate - True for start, false for initialize.
   */
  async function boot(activate) {
    if (state === "created") {
      // Read storage and the clock once so a broken adapter fails before setup.
      env.history.list();
      env.now();
      env.plan = registry.build();
      state = "initializing";
    } else {
      ensure(
        activate && state === "initialized",
        "INVALID_STATE",
        "the runtime is " +
          state +
          ". Each runtime starts once, so create a new one",
      );
      state = "starting";
    }
    // Publish the pending operation before extensions get control.
    opening = Promise.resolve().then(() => open(activate));
    try {
      await opening;
    } catch (error) {
      let failures = [];
      try {
        await stop();
      } catch (rollback) {
        failures =
          rollback instanceof AggregateError ? rollback.errors : [rollback];
      }
      if (failures.length) {
        throw new AggregateError(
          [error, ...failures],
          "Startup and cleanup failed",
          { cause: error },
        );
      }
      throw error;
    }
  }

  return {
    mutable,
    stop,
    /** Register an adapter's cleanup even if the host never starts. @param {Function} fn - Resource release. */
    onDispose(fn) {
      cleanup.push(fn);
    },
    /** Acquire module resources without accepting requests. */
    initialize: () => boot(false),
    /** Start a fresh or explicitly initialized runtime. */
    start: () => boot(true),
    /** Expose lifecycle progress without extension details. */
    health: () => ({ state }),
    /** Check admission for timers and public entry points. */
    running: () => state === "running",
  };
}
