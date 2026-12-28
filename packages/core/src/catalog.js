// Build a complete plan before running any plugin code. Failed validation leaves no live hooks.
import { checks, ensure, validator } from "@shellkit/contracts";
import { defineTool, defineModule, defineAgent } from "@shellkit/sdk";

/**
 * Reserve a unique registry slot.
 * @param {Map} registry - Instance index.
 * @param {string} id - Lookup key.
 * @param {any} value - Trusted definition.
 */
function add(registry, id, value) {
  checks.id(id);
  ensure(!registry.has(id), "DUPLICATE_REGISTRATION", id);
  registry.set(id, value);
}

/**
 * Collect host definitions while registration is open.
 * @param {any} configuration - Validated settings.
 * @returns Registration methods and plan builder.
 */
export function catalog(configuration) {
  const modules = new Map(),
    tools = new Map(),
    agents = new Map(),
    channels = new Map(),
    adapters = new Map();
  /**
   * Resolve enabled modules, schemas and capability order.
   * @returns {any} Fresh execution plan.
   */
  function build() {
    const active = new Map(),
      operations = new Map(),
      owners = new Map(),
      services = new Map(),
      events = new Map(),
      handlers = new Map(),
      tasks = new Map(),
      order = new Set();
    for (const id of Object.keys(configuration.modules ?? {}))
      ensure(modules.has(id), "MODULE_NOT_FOUND", id);
    for (const adapter of adapters.values()) {
      add(owners, adapter.capability, adapter);
      services.set(adapter.capability, adapter.service);
    }
    /**
     * Compile both contracts once per operation.
     * @param {any} tool - Manifest.
     * @param {any} [owner] - Enclosing module.
     */
    function operation(tool, owner) {
      add(operations, tool.id, {
        ...tool,
        owner,
        validate: validator(tool.inputSchema),
        output: tool.outputSchema && validator(tool.outputSchema),
      });
    }
    for (const tool of tools.values()) operation(tool);
    for (const module of modules.values()) {
      const settings = Object.hasOwn(configuration.modules ?? {}, module.id)
        ? configuration.modules[module.id]
        : {};
      if (settings.enabled === false) continue;
      const config = settings.config ?? {};
      if (module.configSchema) validator(module.configSchema)(config);
      const owner = { ...module, config };
      active.set(module.id, owner);
      for (const capability of module.provides ?? [])
        add(owners, capability, owner);
      for (const tool of module.tools ?? []) operation(tool, owner);
      for (const event of module.events ?? [])
        add(events, event.type, {
          version: event.version ?? 1,
          validate: validator(event.schema),
        });
      for (const handler of module.eventHandlers ?? [])
        add(handlers, handler.id, { ...handler, owner });
      for (const task of module.schedules ?? [])
        add(tasks, task.id, { ...task, owner });
    }
    const visiting = new Set();
    /**
     * Walk prerequisites first so setup can safely use their exports.
     * @param {any} item - Consumer.
     */
    function visit(item) {
      if (order.has(item)) return;
      ensure(!visiting.has(item), "DEPENDENCY_CYCLE", item.id);
      visiting.add(item);
      for (const { capability, optional } of item.requires ?? []) {
        const provider = owners.get(capability);
        ensure(
          provider || optional,
          "MISSING_CAPABILITY",
          item.id + " requires " + capability,
        );
        if (provider && active.get(provider.id) === provider) visit(provider);
      }
      visiting.delete(item);
      order.add(item);
    }
    for (const module of active.values()) visit(module);
    for (const tool of operations.values()) visit(tool);
    for (const handler of handlers.values())
      ensure(events.has(handler.type), "EVENT_NOT_FOUND", handler.type);
    for (const agent of agents.values()) {
      ensure(
        typeof adapters.get(agent.aiProvider)?.service.generate === "function",
        "MISSING_CAPABILITY",
        agent.aiProvider,
      );
      for (const id of agent.allowedTools)
        ensure(operations.has(id), "TOOL_NOT_FOUND", id);
    }
    /**
     * Project only declared services into the extension.
     * @param {any} item - Consumer.
     * @returns {import('@shellkit/contracts').Services}
     */
    function context(item) {
      const owner = item.owner ?? item;
      const requirements = [
        ...(item.owner?.requires ?? []),
        ...(item.requires ?? []),
      ];
      return {
        config: structuredClone(owner.config ?? {}),
        dependencies: Object.fromEntries(
          requirements.map(({ capability }) => [
            capability,
            services.get(capability),
          ]),
        ),
      };
    }
    return {
      modules: active,
      tools: operations,
      agents,
      channels,
      adapters,
      events,
      handlers,
      tasks,
      owners,
      services,
      context,
      order: [...order].filter((item) => active.get(item.id) === item),
    };
  }
  return {
    build,
    /**
     * Register a reusable manifest.
     * @param {import('@shellkit/contracts').Module} module - Trusted definition.
     */
    registerModule(module) {
      add(modules, module.id, defineModule(module));
    },
    /**
     * Register a standalone operation.
     * @param {import('@shellkit/contracts').Tool} tool - Trusted definition.
     */
    registerTool(tool) {
      add(tools, tool.id, defineTool(tool));
    },
    /**
     * Snapshot access rules.
     * @param {import('@shellkit/contracts').Agent} agent - Profile.
     */
    registerAgent(agent) {
      add(agents, agent.id, structuredClone(defineAgent(agent)));
    },
    /**
     * Register one implementation per capability.
     * @param {import('@shellkit/contracts').Adapter} adapter - Provider binding.
     */
    registerAdapter(adapter) {
      checks.id(adapter.capability);
      ensure(
        adapter.service &&
          typeof adapter.service === "object" &&
          (!adapter.dispose || typeof adapter.dispose === "function"),
      );
      add(adapters, adapter.id, adapter);
    },
    /**
     * Require an explicit identity resolver.
     * @param {import('@shellkit/contracts').Channel} channel - Transport.
     */
    registerChannel(channel) {
      ensure(
        typeof channel.identify === "function" &&
          typeof channel.setup === "function" &&
          (!channel.dispose || typeof channel.dispose === "function"),
      );
      add(channels, channel.id, channel);
    },
  };
}
