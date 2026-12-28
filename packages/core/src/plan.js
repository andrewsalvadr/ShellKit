// Connect the enabled blocks before running any plugin code. A failed check leaves no live hooks.
import { ensure, explain, validator } from "@shellkit/contracts";
import { add } from "./diagnostics.js";
import { serviceRegistry } from "./services.js";

/**
 * Read a block's on or off switch. Registered blocks are on by default.
 * @param {Record<string,any>} settings - One configuration section.
 * @param {string} id - Block ID.
 * @returns {any} Host settings, or an empty object.
 */
function settingsFor(settings = {}, id) {
  return Object.hasOwn(settings, id) ? settings[id] : {};
}

/**
 * Keep registered blocks that the host has not switched off. A setting for an
 * unknown ID fails, so a typo cannot leave a block running unnoticed.
 * @param {Map<string,any>} registered - Every registered block.
 * @param {Record<string,any>|undefined} settings - One configuration section.
 * @param {string} kind - Readable block type.
 * @param {string} code - Error category for an unknown ID.
 * @returns {Map<string,any>} Enabled blocks in registration order.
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
 * Compile a tool's schemas once.
 * @param {any} plan - Plan being built.
 * @param {any} tool - Validated definition.
 * @param {any} [owner] - Enclosing module.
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
 * Check a module's settings and index everything it contributes.
 * @param {any} plan - Plan being built.
 * @param {any} module - Enabled manifest.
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
 * Give each capability exactly one provider, so registration order never
 * decides which service receives private data.
 * @param {any} plan - Plan being built.
 * @param {string} capability - Declared service name.
 * @param {any} provider - Module or adapter.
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
 * Explain a missing block. A disabled module is the most common cause.
 * @param {Map<string,any>} registered - Every registered module.
 * @param {(module:any)=>boolean|undefined} supplies - Finds the block in a manifest.
 * @param {string} advice - Suggestion when no module supplies it.
 * @returns {string} Sentence ending for the error message.
 */
function missingReason(registered, supplies, advice) {
  const module = [...registered.values()].find(supplies);
  return module ? "but module " + module.id + " is disabled" : advice;
}

/**
 * Order modules so providers start before their consumers, and record who
 * depends on whom.
 * @param {any} plan - Plan being built.
 * @param {Map<string,any>} registered - Every registered module, for error hints.
 * @returns {any[]} Modules in setup order.
 */
function resolveRequirements(plan, registered) {
  const visiting = new Set(),
    done = new Set();
  /**
   * Walk prerequisites first so setup can safely use their exports.
   * @param {any} item - Module or tool with requirements.
   * @param {'module'|'tool'} type - Consumer type.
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
 * Remember one link between blocks for connections().
 * @param {any} plan - Plan being built.
 * @param {'module'|'tool'|'agent'|'handler'} type - Consumer type.
 * @param {string} id - Consumer ID.
 * @param {string} needs - Capability, tool or event name.
 * @param {any} provider - Block that supplies it, if present.
 * @param {boolean} [optional] - Whether the consumer works without it.
 */
function connect(plan, type, id, needs, provider, optional = false) {
  plan.connections.push({ type, id, needs, provider: provider?.id, optional });
}

/**
 * Drop optional handlers whose event is absent. Any other unknown event fails.
 * @param {any} plan - Plan being built.
 * @param {Map<string,any>} registered - Every registered module, for error hints.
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
          (module) => module.events?.some((item) => item.type === type),
          "but no module declares it",
        ),
    );
    connect(plan, "handler", id, type, event?.owner, optional);
    if (!event) plan.handlers.delete(id);
  }
}

/**
 * Check that each enabled agent has its provider and every allowed tool.
 * @param {any} plan - Plan being built.
 * @param {Map<string,any>} registered - Every registered module, for error hints.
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
            (module) => module.tools?.some((item) => item.id === name),
            "but no tool with that ID is registered",
          ),
      );
      connect(plan, "agent", id, name, tool.owner ?? tool);
    }
  }
}

/**
 * Resolve everything the host enabled into one executable plan.
 * @param {{modules:Map,tools:Map,agents:Map,channels:Map,adapters:Map}} registered - Host registrations.
 * @param {any} configuration - Validated settings.
 * @returns {any} Fresh plan with lookup tables, setup order and connections.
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
