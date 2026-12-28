// Composition root. Each host gets independent registries, state, timers and cleanup.
import { checks, ensure } from "@shellkit/contracts";
import { orchestration } from "./agents.js";
import { automation } from "./events.js";
import { catalog } from "./catalog.js";
import { authorize, recorder } from "./execution.js";
import { toolEngine } from "./tools.js";
export { authorize };
export { ShellKitError } from "@shellkit/contracts";
/**
 * @typedef {import('@shellkit/contracts').Options} Options
 * @typedef {import('@shellkit/contracts').Principal} Principal
 * @typedef {{name?:string,timezone?:string,modules?:Record<string,{enabled?:boolean,config?:object}>,retention?:number,history?:boolean,approvalMs?:number}} Configuration
 * @typedef {{configuration?:Configuration,storage?:import('@shellkit/contracts').Storage,clock?:{now:()=>number,every:(ms:number,callback:()=>any)=>()=>void},policy?:(action:{tool:string,input:unknown,principal:Principal,agentId?:string})=>boolean|Promise<boolean>,summarize?:(tool:string,input:any)=>object}} Settings
 */

/**
 * Copy only trusted public fields, excluding internal recursion and agent flags.
 * @param {Options} options - Host assertion.
 * @returns {Options}
 */
function caller({
  principal,
  signal,
  correlationId,
  approvalId,
  conversationId,
  idempotencyKey,
}) {
  return {
    principal: structuredClone(principal),
    signal,
    correlationId,
    approvalId,
    conversationId,
    idempotencyKey,
  };
}

/**
 * Compose one runtime.
 * @param {Settings} [settings] - Host-owned policy, clock, storage and public config.
 * @returns Runtime facade.
 */
export function createShellKit(settings = {}) {
  if (settings.storage)
    ensure(
      ["get", "set", "delete"].every(
        (key) => typeof settings.storage?.[key] === "function",
      ),
    );
  if (settings.clock)
    ensure(
      typeof settings.clock.now === "function" &&
        typeof settings.clock.every === "function",
    );
  for (const callback of [settings.policy, settings.summarize])
    ensure(callback === undefined || typeof callback === "function");
  const configuration = structuredClone(settings.configuration ?? {});
  checks.configuration(configuration);
  try {
    new Intl.DateTimeFormat("en", { timeZone: configuration.timezone });
  } catch {
    ensure(false, "INVALID_CONFIGURATION", "Invalid timezone");
  }
  let state = "created";
  const registry = catalog(configuration);
  /** @type {Function[]} */
  const cleanup = [];
  /** @type {Function[]} */
  const timers = [];
  /** @type {any} */
  const env = {
    ...settings,
    configuration,
    storage: settings.storage ?? new Map(),
    now: () => settings.clock?.now() ?? Date.now(),
    running: () => state === "running",
  };
  Object.assign(env, recorder(env));
  const tools = toolEngine(env);
  const invoke = orchestration(env, tools.execute);
  const events = automation(env, tools.execute);
  /** Reject mutation once setup has begun. */
  function mutable() {
    ensure(state === "created", "REGISTRATION_CLOSED");
  }
  /** Validate all references without starting services. */
  function validate() {
    mutable();
    return [...registry.build().owners.keys()];
  }
  /** Release every acquired resource in reverse order, reporting all cleanup failures. */
  async function dispose() {
    const errors = [];
    for (const fn of cleanup.reverse())
      try {
        await fn();
      } catch (error) {
        errors.push(error);
      }
    cleanup.length = 0;
    state = "stopped";
    if (errors.length) throw new AggregateError(errors, "Cleanup failed");
  }
  /** Acquire resources with rollback on any failed setup. */
  async function initialize() {
    mutable();
    const plan = (env.plan = registry.build());
    state = "initializing";
    try {
      for (const module of plan.order) {
        cleanup.push(() => module.dispose?.());
        const provided = await module.setup?.(plan.context(module));
        for (const key of module.provides ?? [])
          plan.services.set(
            key,
            provided && Object.hasOwn(provided, key) ? provided[key] : true,
          );
      }
      state = "initialized";
    } catch (error) {
      await dispose();
      throw error;
    }
  }
  /** Start entry points after successful validation. */
  async function start() {
    if (state === "created") await initialize();
    ensure(state === "initialized", "INVALID_STATE");
    state = "starting";
    try {
      for (const channel of env.plan.channels.values()) {
        cleanup.push(() => channel.dispose?.());
        await channel.setup(
          async ({ agentId, message, externalId, conversationId }) => {
            ensure(env.running(), "NOT_RUNNING");
            const principal = await channel.identify(externalId);
            ensure(principal, "PERMISSION_DENIED");
            return invoke(agentId, message, {
              principal: structuredClone(principal),
              conversationId,
              source: channel.id,
            });
          },
        );
      }
      events.schedule(timers);
      state = "running";
    } catch (error) {
      state = "initialized";
      await stop();
      throw error;
    }
  }
  /** Close admission, drain active work and dispose resources. */
  async function stop() {
    if (state === "stopped") return;
    ensure(
      ["running", "initialized", "created"].includes(state),
      "INVALID_STATE",
    );
    state = "stopping";
    for (const cancel of timers) {
      try {
        cancel();
      } catch (error) {
        cleanup.push(() => {
          throw error;
        });
      }
    }
    await env.drain();
    await dispose();
  }
  return {
    validate,
    initialize,
    start,
    stop,
    /**
     * Register trusted business logic.
     * @param {import('@shellkit/contracts').Module} item - Manifest.
     */
    registerModule(item) {
      mutable();
      registry.registerModule(item);
    },
    /**
     * Register an independent operation.
     * @param {import('@shellkit/contracts').Tool} item - Tool.
     */
    registerTool(item) {
      mutable();
      registry.registerTool(item);
    },
    /**
     * Bind a provider.
     * @param {import('@shellkit/contracts').Adapter} item - Adapter.
     */
    registerAdapter(item) {
      mutable();
      registry.registerAdapter(item);
      cleanup.push(() => item.dispose?.());
    },
    /**
     * Add a profile.
     * @param {import('@shellkit/contracts').Agent} item - Access rules.
     */
    registerAgent(item) {
      mutable();
      registry.registerAgent(item);
    },
    /**
     * Add a trusted transport.
     * @param {import('@shellkit/contracts').Channel} item - Channel.
     */
    registerChannel(item) {
      mutable();
      registry.registerChannel(item);
    },
    /**
     * List IDs without exposing credentials or instructions.
     * @returns {Record<string,string[]>}
     */
    inspect() {
      const plan = env.plan ?? registry.build();
      return Object.fromEntries(
        [
          "modules",
          "agents",
          "tools",
          "channels",
          "adapters",
          "owners",
          "events",
          "tasks",
        ].map((key) => [
          key === "owners" ? "capabilities" : key,
          [...plan[key].keys()],
        ]),
      );
    },
    /** Report lifecycle state without configuration details. */
    health() {
      return { state };
    },
    /**
     * Execute without a model.
     * @param {string} id - Tool.
     * @param {unknown} input - Arguments.
     * @param {Options} options - Trusted caller.
     * @returns {Promise<import('@shellkit/contracts').Result>}
     */
    async executeTool(id, input, options) {
      ensure(env.running(), "NOT_RUNNING");
      return tools.execute(id, input, caller(options));
    },
    /**
     * Ask a configured profile.
     * @param {string} id - Agent.
     * @param {string} message - User text.
     * @param {Options} options - Caller scope.
     * @returns {Promise<{status:string,executionId:string,correlationId:string,text?:string,approvalId?:string,toolCalls?:number}>}
     */
    async invokeAgent(id, message, options) {
      ensure(env.running(), "NOT_RUNNING");
      return invoke(id, message, caller(options));
    },
    /**
     * Publish a validated event.
     * @param {import('@shellkit/contracts').Event} event - Envelope.
     * @param {Options} options - Publisher.
     * @returns {Promise<import('@shellkit/contracts').DispatchResult>}
     */
    async dispatch(event, options) {
      const { principal, signal, correlationId } = caller(options);
      return events.dispatch(event, { principal, signal, correlationId });
    },
    /**
     * Inspect completed work, newest first.
     * @param {Principal} principal - Auditor.
     * @returns {import('@shellkit/contracts').Execution[]}
     */
    history(principal) {
      authorize(principal, ["executions.read"]);
      return structuredClone(env.storage.get("history") ?? []);
    },
    listApprovals: tools.listApprovals,
    resolveApproval: tools.resolveApproval,
  };
}
