// Composition root. Each host gets independent registries, state, timers and cleanup.
import { checks, ensure, explain } from "@shellkit/contracts";
import { orchestration } from "./agents.js";
import { automation } from "./events.js";
import { lifecycle } from "./lifecycle.js";
import { catalog } from "./catalog.js";
import { checkSettings } from "./diagnostics.js";
import { authorize, recorder } from "./execution.js";
import { guardStorage, historyLog } from "./storage.js";
import { toolEngine } from "./tools.js";
export { authorize };
export { ShellKitError } from "@shellkit/contracts";
/**
 * @typedef {import('@shellkit/contracts').Options} Options
 * @typedef {import('@shellkit/contracts').Principal} Principal
 * @typedef {{name?:string,timezone?:string,modules?:Record<string,{enabled?:boolean,config?:object}>,agents?:Record<string,{enabled?:boolean}>,channels?:Record<string,{enabled?:boolean}>,retention?:number,history?:boolean,approvalMs?:number,requireIndependentReviewer?:boolean}} Configuration
 * @typedef {{configuration?:Configuration,storage?:import('@shellkit/contracts').Storage,clock?:{now:()=>number,every:(ms:number,callback:()=>any)=>()=>void},policy?:(action:{tool:string,input:unknown,principal:Principal,agentId?:string})=>boolean|Promise<boolean>,summarize?:(tool:string,input:any)=>object,onHistoryError?:(error:unknown)=>void}} Settings
 */

/**
 * Copy only trusted public fields, excluding internal recursion and agent flags.
 * @param {Options} options - Host assertion.
 * @returns {Options}
 */
function caller(options) {
  ensure(
    options?.principal,
    "PERMISSION_DENIED",
    "pass the verified caller as { principal: { id, permissions } }",
  );
  const {
    principal,
    signal,
    correlationId,
    approvalId,
    conversationId,
    conversationScope,
    idempotencyKey,
  } = options;
  explain("principal", () => checks.principal(principal, "PERMISSION_DENIED"));
  return {
    principal: structuredClone(principal),
    signal,
    correlationId,
    approvalId,
    conversationId,
    conversationScope,
    idempotencyKey,
  };
}

/**
 * Compose one runtime.
 * @param {Settings} [settings] - Host-owned policy, clock, storage and public config.
 * @returns Runtime facade.
 */
export function createShellKit(settings = {}) {
  checkSettings(settings);
  const configuration = structuredClone(settings.configuration ?? {});
  explain("configuration", () => checks.configuration(configuration));
  try {
    new Intl.DateTimeFormat("en", { timeZone: configuration.timezone });
  } catch {
    ensure(
      false,
      "INVALID_CONFIGURATION",
      "configuration: unknown timezone. Use a name such as Europe/London",
    );
  }
  const registry = catalog(configuration);
  const storage = guardStorage(settings.storage ?? new Map());
  const retention = configuration.retention ?? 500;
  const { clock } = settings;
  /** @type {any} */
  const env = {
    ...settings,
    configuration,
    retention,
    storage,
    history: historyLog(storage, {
      enabled: configuration.history !== false,
      retention,
      onError: settings.onHistoryError,
    }),
    /** Read the host clock and refuse values that cannot be recorded. */
    now() {
      const time = clock ? clock.now() : Date.now();
      ensure(
        Number.isFinite(time),
        "INVALID_CONFIGURATION",
        "clock.now must return milliseconds",
      );
      return time;
    },
  };
  Object.assign(env, recorder(env));
  const tools = toolEngine(env);
  const invoke = orchestration(env, tools.execute);
  const events = automation(env, tools.execute);
  const { mutable, onDispose, initialize, start, stop, health, running } =
    lifecycle(env, registry, invoke, events.schedule);
  env.running = running;
  /** Validate all references without starting services. */
  function validate() {
    mutable();
    return [...registry.build().owners.keys()];
  }
  /** Explain an early or late call instead of reporting only a code. */
  function ready() {
    ensure(
      env.running(),
      "NOT_RUNNING",
      "the runtime is " +
        health().state +
        ". It accepts work only after await shell.start() and before stop()",
    );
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
      onDispose(() => item.dispose?.());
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
    /**
     * Show which block supplies each need. Filter by provider to see what
     * depends on a block before removing it.
     * @returns {import('@shellkit/contracts').Connection[]}
     */
    connections() {
      const plan = env.plan ?? registry.build();
      return structuredClone(plan.connections);
    },
    /** Report lifecycle state without configuration details. */
    health,
    /**
     * Execute without a model.
     * @param {string} id - Tool.
     * @param {unknown} input - Arguments.
     * @param {Options} options - Trusted caller.
     * @returns {Promise<import('@shellkit/contracts').Result>}
     */
    async executeTool(id, input, options) {
      ready();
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
      ready();
      return invoke(id, message, caller(options));
    },
    /**
     * Publish a validated event.
     * @param {import('@shellkit/contracts').Event} event - Envelope.
     * @param {Options} options - Publisher.
     * @returns {Promise<import('@shellkit/contracts').DispatchResult>}
     */
    async dispatch(event, options) {
      ready();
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
      return structuredClone(env.history.list());
    },
    listApprovals: tools.listApprovals,
    resolveApproval: tools.resolveApproval,
  };
}
