// Collect the host's trusted blocks while registration is open. plan.js connects them.
import { checks, ensure } from "@shellkit/contracts";
import { defineTool, defineModule, defineAgent } from "@shellkit/sdk";
import { copyModule, copyOperation } from "./definitions.js";
import { add, explain } from "./diagnostics.js";
import { buildPlan } from "./plan.js";

/**
 * Create one host's registries.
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
   * Validate a definition, copy it and reserve its ID.
   * @param {Map} registry - Registry for this block type.
   * @param {string} kind - Readable block type.
   * @param {any} definition - Host input, possibly malformed.
   * @param {(definition:any)=>any} prepare - Check and copy.
   */
  function register(registry, kind, definition, prepare) {
    const { id } = definition ?? {};
    const prepared = explain(
      typeof id === "string" ? kind + " " + id : kind,
      () => {
        ensure(definition && typeof definition === "object");
        checks.id(id);
        return prepare(definition);
      },
    );
    add(registry, id, prepared, kind);
  }

  return {
    /** Resolve enabled blocks into a fresh execution plan. @returns {any} */
    build: () =>
      buildPlan({ modules, tools, agents, channels, adapters }, configuration),
    /**
     * Register a reusable manifest.
     * @param {import('@shellkit/contracts').Module} module - Trusted definition.
     */
    registerModule(module) {
      register(modules, "module", module, (item) =>
        copyModule(defineModule(item)),
      );
    },
    /**
     * Register a standalone operation.
     * @param {import('@shellkit/contracts').Tool} tool - Trusted definition.
     */
    registerTool(tool) {
      register(tools, "tool", tool, (item) => copyOperation(defineTool(item)));
    },
    /**
     * Snapshot access rules.
     * @param {import('@shellkit/contracts').Agent} agent - Profile.
     */
    registerAgent(agent) {
      register(agents, "agent", agent, (item) =>
        structuredClone(defineAgent(item)),
      );
    },
    /**
     * Register one implementation per capability.
     * @param {import('@shellkit/contracts').Adapter} adapter - Provider binding.
     */
    registerAdapter(adapter) {
      register(adapters, "adapter", adapter, (item) => {
        checks.id(item.capability);
        ensure(
          item.service && typeof item.service === "object",
          "INVALID_CONFIGURATION",
          "service must be an object",
        );
        ensure(
          !item.dispose || typeof item.dispose === "function",
          "INVALID_CONFIGURATION",
          "dispose must be a function",
        );
        return item;
      });
    },
    /**
     * Require an explicit identity resolver.
     * @param {import('@shellkit/contracts').Channel} channel - Transport.
     */
    registerChannel(channel) {
      register(channels, "channel", channel, (item) => {
        for (const method of ["identify", "setup"])
          ensure(
            typeof item[method] === "function",
            "INVALID_CONFIGURATION",
            method + " must be a function",
          );
        ensure(
          !item.dispose || typeof item.dispose === "function",
          "INVALID_CONFIGURATION",
          "dispose must be a function",
        );
        return item;
      });
    },
  };
}
