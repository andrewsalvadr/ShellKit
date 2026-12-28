// Connect the LEGO blocks: check what each one needs, find who provides it and choose the setup
// order.
import { ensure, explain, validator } from "@shellkit/contracts";
import { add } from "./diagnostics.js";
import { serviceRegistry } from "./services.js";

/**
 * Find the host's settings for one block. A block without settings is switched
 * on.
 * @param {Record<string,any>} settings - One section of the configuration.
 * @param {string} id - Block ID.
 * @returns {any} Settings of the block, or an empty object.
 */
function settingsFor(settings = {}, id) {
  return Object.hasOwn(settings, id) ? settings[id] : {};
}

/**
 * Keep only the blocks that are switched on. A setting for an unknown block is
 * an error. Otherwise a typing mistake could leave a block running unnoticed.
 * @param {Map<string,any>} registered - All registered blocks of one type.
 * @param {Record<string,any>|undefined} settings - One section of the configuration.
 * @param {string} kind - Block type for the error message.
 * @param {string} code - Error code for an unknown block.
 * @returns {Map<string,any>} Enabled blocks in the order they were registered.
 */
function enabledBlocks(registered, settings, kind, code) {
  for (const id of Object.keys(settings ?? {}))
    ensure(
      registered.has(id),
      code,
      "configuration names " + kind + " " + id + ", but it is not registered",
    );

  return new Map(
    [...registered].filter(
      ([id]) => settingsFor(settings, id).enabled !== false,
    ),
  );
}

/**
 * Add a tool to the plan and prepare its input and output checks.
 * @param {any} plan - Plan being built.
 * @param {any} tool - Checked tool definition.
 * @param {any} [owner] - Module that contains the tool, if there is one.
 */
function addTool(plan, tool, owner) {
  const compiled = {
    ...tool,
    owner,
    validate: validator(tool.inputSchema),
    output: tool.outputSchema && validator(tool.outputSchema),
  };

  add(plan.tools, tool.id, compiled, "tool");
}

/**
 * Check a module's settings and add everything it contains to the plan.
 * @param {any} plan - Plan being built.
 * @param {any} module - Enabled module.
 * @param {object} config - Host settings for this module.
 */
function addModule(plan, module, config) {
  const { configSchema } = module;
  if (configSchema)
    explain("module " + module.id + " config", () =>
      validator(configSchema)(config),
    );

  const owner = { ...module, config };
  plan.modules.set(module.id, owner);
  for (const capability of module.provides ?? [])
    addProvider(plan, capability, owner);
  for (const tool of module.tools ?? []) addTool(plan, tool, owner);
  for (const event of module.events ?? []) {
    const definition = {
      owner,
      version: event.version ?? 1,
      validate: explain("event " + event.type, () => validator(event.schema)),
    };

    add(plan.events, event.type, definition, "event");
  }

  for (const handler of module.eventHandlers ?? [])
    add(plan.handlers, handler.id, { ...handler, owner }, "event handler");
  for (const task of module.schedules ?? [])
    add(plan.tasks, task.id, { ...task, owner }, "schedule");
}

/**
 * Remember who provides a capability. Only one block may provide each one.
 * Otherwise the registration order would decide where private data goes.
 * @param {any} plan - Plan being built.
 * @param {string} capability - Name of the service, such as records.read.
 * @param {any} provider - Module or adapter that supplies it.
 */
function addProvider(plan, capability, provider) {
  const current = plan.owners.get(capability);
  ensure(
    !current,
    "DUPLICATE_REGISTRATION",
    capability + " is provided by both " + current?.id + " and " + provider.id,
  );

  plan.owners.set(capability, provider);
}

/**
 * Explain why something is missing. Often its module was only switched off.
 * @param {Map<string,any>} registered - Every registered module, used to write helpful errors.
 * @param {(module:any)=>boolean|undefined} supplies - Tells whether a module contains the missing item.
 * @param {string} advice - Text to use when no module contains it.
 * @returns {string} End of the error message.
 */
function missingReason(registered, supplies, advice) {
  const module = [...registered.values()].find(supplies);
  return module ? "but module " + module.id + " is disabled" : advice;
}

/**
 * Check that every requirement is met and find the right setup order. A
 * provider is always set up before the blocks that use it.
 * @param {any} plan - Plan being built.
 * @param {Map<string,any>} registered - Every registered module, used to write helpful errors.
 * @returns {any[]} Modules in setup order.
 */
function resolveRequirements(plan, registered) {
  const visiting = new Set(),
    done = new Set();

  /**
   * Check one block after first checking everything it depends on.
   * @param {any} item - Module or tool.
   * @param {'module'|'tool'} type - Whether the item is a module or a tool.
   */
  function visit(item, type) {
    if (done.has(item)) return;
    ensure(
      !visiting.has(item),
      "DEPENDENCY_CYCLE",
      [...visiting, item].map(({ id }) => id).join(" -> "),
    );

    visiting.add(item);
    for (const { capability, optional, methods } of item.requires ?? []) {
      const provider = plan.owners.get(capability);
      ensure(
        provider || optional,
        "MISSING_CAPABILITY",
        item.id +
          " requires " +
          capability +
          ", " +
          missingReason(
            registered,
            (module) => module.provides?.includes(capability),
            "but no adapter or module provides it",
          ),
      );

      connect(plan, type, item.id, capability, provider, optional);
      if (!provider) continue;
      plan.services.require(capability, item.id, methods);
      if (plan.modules.get(provider.id) === provider) visit(provider, "module");
    }

    visiting.delete(item);
    done.add(item);
  }

  for (const module of plan.modules.values()) visit(module, "module");
  for (const tool of plan.tools.values()) visit(tool, "tool");
  return [...done].filter((item) => plan.modules.get(item.id) === item);
}

/**
 * Save one connection, so connections() can show it.
 * @param {any} plan - Plan being built.
 * @param {'module'|'tool'|'agent'|'handler'} type - Type of the block that needs something.
 * @param {string} id - ID of that block.
 * @param {string} needs - Name of the service, tool or event it needs.
 * @param {any} provider - Block that supplies it, if there is one.
 * @param {boolean} [optional] - True if the block also works without it.
 */
function connect(plan, type, id, needs, provider, optional = false) {
  plan.connections.push({ type, id, needs, provider: provider?.id, optional });
}

/**
 * Connect event handlers to their events. An optional handler is left out if
 * its event does not exist. Any other missing event is an error.
 * @param {any} plan - Plan being built.
 * @param {Map<string,any>} registered - Every registered module, used to write helpful errors.
 */
function connectHandlers(plan, registered) {
  for (const [id, handler] of plan.handlers) {
    const { type, optional } = handler;
    const event = plan.events.get(type);
    ensure(
      event || optional,
      "EVENT_NOT_FOUND",
      "event handler " +
        id +
        " listens to " +
        type +
        ", " +
        missingReason(
          registered,
          (module) =>
            module.events?.some(
              (/** @type {any} */ item) => item.type === type,
            ),
          "but no module declares it",
        ),
    );

    connect(plan, "handler", id, type, event?.owner, optional);
    if (!event) plan.handlers.delete(id);
  }
}

/**
 * Check that each agent's AI provider and allowed tools exist.
 * @param {any} plan - Plan being built.
 * @param {Map<string,any>} registered - Every registered module, used to write helpful errors.
 */
function connectAgents(plan, registered) {
  for (const { id, aiProvider, allowedTools } of plan.agents.values()) {
    const provider = plan.adapters.get(aiProvider);
    ensure(
      typeof provider?.service.generate === "function",
      "MISSING_CAPABILITY",
      "agent " +
        id +
        " uses " +
        aiProvider +
        ", but no adapter with that ID has a generate() method",
    );

    connect(plan, "agent", id, provider.capability, provider);
    for (const name of allowedTools) {
      const tool = plan.tools.get(name);
      ensure(
        tool,
        "TOOL_NOT_FOUND",
        "agent " +
          id +
          " allows " +
          name +
          ", " +
          missingReason(
            registered,
            (module) =>
              module.tools?.some((/** @type {any} */ item) => item.id === name),
            "but no tool with that ID is registered",
          ),
      );

      connect(plan, "agent", id, name, tool.owner ?? tool);
    }
  }
}

/**
 * Connect all enabled blocks before any of their code runs. If something is
 * missing, startup stops here and nothing needs to be cleaned up.
 * @param {Record<'modules'|'tools'|'agents'|'channels'|'adapters',Map<string,any>>} registered - All registered blocks.
 * @param {any} configuration - Checked host configuration.
 * @returns {any} Plan with all blocks, their setup order and connections.
 */
export function buildPlan(registered, configuration) {
  const { modules, agents, channels } = configuration;
  const owners = new Map();

  /** @type {any} */
  const plan = {
    modules: new Map(),
    tools: new Map(),
    agents: enabledBlocks(
      registered.agents,
      agents,
      "agent",
      "AGENT_NOT_FOUND",
    ),
    channels: enabledBlocks(
      registered.channels,
      channels,
      "channel",
      "CHANNEL_NOT_FOUND",
    ),
    adapters: registered.adapters,
    events: new Map(),
    handlers: new Map(),
    tasks: new Map(),
    owners,
    services: serviceRegistry(owners),
    connections: [],
  };

  const enabled = enabledBlocks(
    registered.modules,
    modules,
    "module",
    "MODULE_NOT_FOUND",
  );

  for (const adapter of registered.adapters.values())
    addProvider(plan, adapter.capability, adapter);
  for (const tool of registered.tools.values()) addTool(plan, tool);
  for (const [id, module] of enabled)
    addModule(plan, module, settingsFor(modules, id).config ?? {});
  plan.order = resolveRequirements(plan, registered.modules);
  for (const { capability, service } of registered.adapters.values())
    plan.services.bind(capability, service);
  connectHandlers(plan, registered.modules);
  connectAgents(plan, registered.modules);
  return plan;
}
