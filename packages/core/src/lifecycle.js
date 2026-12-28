// Start and stop a runtime in a safe order, and clean up after a failed start.
import { ensure } from "@shellkit/contracts";

/**
 * Run all cleanup functions, last opened first. If one fails, the others still
 * run.
 * @param {Function[]} stack - Cleanup functions.
 * @param {unknown[]} errors - Receives every failure.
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
 * Create the functions that start and stop one runtime in a safe order.
 * @param {import('./execution.js').Runtime} env - Shared parts of this runtime, such as the plan, storage and settings.
 * @param {ReturnType<import('./catalog.js').catalog>} registry - Registered blocks.
 * @param {Function} invoke - Sends a message to an agent with all checks.
 * @param {Function} schedule - Starts the timers.
 * @returns Functions for registration, startup, shutdown and state.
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

  /** Refuse new blocks once startup has begun. */
  function mutable() {
    ensure(
      state === "created",
      "REGISTRATION_CLOSED",
      "the runtime is " +
        state +
        ". Register and validate blocks before start()",
    );
  }

  /** Stop the startup if the host called stop() in the meantime. */
  function checkStartup() {
    ensure(state !== "stopping", "STARTUP_CANCELLED");
  }

  /**
   * Handle one message from a channel. The channel first says who sent it.
   * Unknown senders are refused before any model is called.
   * @param {import('@shellkit/contracts').Channel} channel - Channel that received the message.
   * @param {import('@shellkit/contracts').Inbound} request - Message, sender and agent.
   * @returns {Promise<any>} Reply from the agent.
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
   * Set up the modules, then open channels and timers. Each cleanup is
   * remembered before its setup runs, because a setup can fail halfway.
   * @param {boolean} activate - False sets up the modules only.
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
      await channel.setup((/** @type {any} */ request) =>
        receive(channel, request),
      );

      checkStartup();
    }

    schedule(timers);
    checkStartup();
    state = "running";
  }

  /**
   * Shut down in order: finish the current setup step, stop timers, wait for
   * running work, then close services.
   */
  async function close() {
    // Startup reports its own error. Only wait for the hook here to avoid
    // waiting on the rollback that calls stop() in the first place.
    if (opening) await Promise.allSettled([opening]);
    /** @type {unknown[]} */
    const errors = [];
    await release(timers, errors);
    await env.drain();
    await release(cleanup, errors);
    state = "stopped";
    if (errors.length) throw new AggregateError(errors, "Cleanup failed");
  }

  /**
   * Refuse new work and shut down. Calling it several times shares one
   * shutdown.
   */
  async function stop() {
    if (state === "stopped") return;
    state = "stopping";
    shutdown ??= Promise.resolve().then(close);
    return shutdown;
  }

  /**
   * Start the runtime. A mistake found before setup can be corrected and tried
   * again. After a failed setup, everything already opened is closed.
   * @param {boolean} activate - True for start(), false for initialize().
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
    /**
     * Remember a cleanup function for later. It also runs if the runtime never
     * started.
     * @param {Function} fn - Cleanup function.
     */
    onDispose(fn) {
      cleanup.push(fn);
    },

    /** Set up the modules without accepting work yet. */
    initialize: () => boot(false),
    /** Set up everything and begin accepting work. */
    start: () => boot(true),
    /** Report the current state. */
    health: () => ({ state }),
    /** Tell whether new work is accepted. */
    running: () => state === "running",
  };
}
