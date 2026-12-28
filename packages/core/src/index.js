// Start reading here. createShellKit puts all parts together and offers the public functions.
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
 * Check who is calling and keep only the options a host may set. Internal
 * details, such as the current agent, can never be passed in from outside.
 * @param {Options} options - Options from the host, including the verified caller.
 * @returns {Options} Clean copy of the allowed options.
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
 * Create one ShellKit runtime. Every runtime has its own blocks, records,
 * timers and approvals, so two of them never affect each other.
 * @param {Settings} [settings] - Host settings, such as configuration, policy, storage and clock.
 * @returns Methods the host uses to register blocks, start, run work and stop.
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

    /** Read the current time and refuse a value that is not a usable number. */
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

  /**
   * Check that all enabled blocks fit together without starting anything.
   * Returns the names of the available capabilities.
   */
  function validate() {
    mutable();
    return [...registry.build().owners.keys()];
  }

  /** Stop a call that arrives before start() or after stop(), and explain why. */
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
     * Add a module, which is a group of related tools, events and schedules.
     * @param {import('@shellkit/contracts').Module} item - Module definition.
     */
    registerModule(item) {
      mutable();
      registry.registerModule(item);
    },

    /**
     * Add a single tool that does not belong to a module.
     * @param {import('@shellkit/contracts').Tool} item - Tool definition.
     */
    registerTool(item) {
      mutable();
      registry.registerTool(item);
    },

    /**
     * Add an adapter, which connects an outside service such as an AI model.
     * Its dispose function runs when the runtime stops.
     * @param {import('@shellkit/contracts').Adapter} item - Adapter definition.
     */
    registerAdapter(item) {
      mutable();
      registry.registerAdapter(item);
      onDispose(() => item.dispose?.());
    },

    /**
     * Add an agent profile with its instructions, tools and permissions.
     * @param {import('@shellkit/contracts').Agent} item - Agent definition.
     */
    registerAgent(item) {
      mutable();
      registry.registerAgent(item);
    },

    /**
     * Add a channel, which receives messages and returns replies.
     * @param {import('@shellkit/contracts').Channel} item - Channel definition.
     */
    registerChannel(item) {
      mutable();
      registry.registerChannel(item);
    },

    /**
     * List the IDs of the enabled blocks. Instructions and credentials are
     * left out.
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
     * Show which block supplies what another block needs. Filter by provider
     * to see what would stop working before you remove a block.
     * @returns {import('@shellkit/contracts').Connection[]}
     */
    connections() {
      const plan = env.plan ?? registry.build();
      return structuredClone(plan.connections);
    },

    /** Report lifecycle state without configuration details. */
    health,
    /**
     * Run one tool directly, without AI.
     * @param {string} id - Tool ID, such as calculator.add.
     * @param {unknown} input - Arguments for the tool.
     * @param {Options} options - The verified caller and optional keys.
     * @returns {Promise<import('@shellkit/contracts').Result>} Status, IDs and the output, or an approval ID when a person must decide first.
     */
    async executeTool(id, input, options) {
      ready();
      return tools.execute(id, input, caller(options));
    },

    /**
     * Send one message to an agent and wait for its reply.
     * @param {string} id - Agent ID.
     * @param {string} message - Text from the user.
     * @param {Options} options - The verified caller and optional conversation ID.
     * @returns {Promise<{status:string,executionId:string,correlationId:string,text?:string,approvalId?:string,toolCalls?:number}>} Reply text, or an approval ID when a person must decide first.
     */
    async invokeAgent(id, message, options) {
      ready();
      return invoke(id, message, caller(options));
    },

    /**
     * Announce that something happened and run every handler that listens for
     * it.
     * @param {import('@shellkit/contracts').Event} event - Event type and data.
     * @param {Options} options - The verified sender.
     * @returns {Promise<import('@shellkit/contracts').DispatchResult>} Overall status and the result of each handler.
     */
    async dispatch(event, options) {
      ready();
      const { principal, signal, correlationId } = caller(options);
      return events.dispatch(event, { principal, signal, correlationId });
    },

    /**
     * List finished work, newest first.
     * @param {Principal} principal - Caller who needs the executions.read permission.
     * @returns {import('@shellkit/contracts').Execution[]} Copies of the stored records.
     */
    history(principal) {
      authorize(principal, ["executions.read"]);
      return structuredClone(env.history.list());
    },

    listApprovals: tools.listApprovals,
    resolveApproval: tools.resolveApproval,
  };
}
