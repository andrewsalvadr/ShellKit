// Collect the host's trusted blocks while registration is open. plan.js connects them.
import { blockName, checks, ensure, explain } from "@shellkit/contracts";
import { defineTool, defineModule, defineAgent } from "@shellkit/sdk";
import { copyModule, copyOperation } from "./definitions.js";
import { add } from "./diagnostics.js";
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
   * Check a host object that has no SDK definition helper.
   * @param {string} kind - Readable block type.
   * @param {any} definition - Host input, possibly malformed.
   * @param {(definition:any)=>void} check - Rules for this block type.
   */
  function inspect(kind, definition, check) {
    explain(blockName(kind, definition), () => {
      ensure(
        definition && typeof definition === "object",
        "INVALID_CONFIGURATION",
        "must be object",
      );
      explain("id", () => checks.id(definition.id));
      check(definition);
      ensure(
        !definition.dispose || typeof definition.dispose === "function",
        "INVALID_CONFIGURATION",
        "dispose must be a function",
      );
    });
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
      const copy = copyModule(defineModule(module));
      add(modules, copy.id, copy, "module");
    },
    /**
     * Register a standalone operation.
     * @param {import('@shellkit/contracts').Tool} tool - Trusted definition.
     */
    registerTool(tool) {
      const copy = copyOperation(defineTool(tool));
      add(tools, copy.id, copy, "tool");
    },
    /**
     * Snapshot access rules.
     * @param {import('@shellkit/contracts').Agent} agent - Profile.
     */
    registerAgent(agent) {
      const copy = structuredClone(defineAgent(agent));
      add(agents, copy.id, copy, "agent");
    },
    /**
     * Register one implementation per capability.
     * @param {import('@shellkit/contracts').Adapter} adapter - Provider binding.
     */
    registerAdapter(adapter) {
      inspect("adapter", adapter, ({ capability, service }) => {
        explain("capability", () => checks.id(capability));
        ensure(
          service && typeof service === "object",
          "INVALID_CONFIGURATION",
          "service must be an object",
        );
      });
      add(adapters, adapter.id, adapter, "adapter");
    },
    /**
     * Require an explicit identity resolver.
     * @param {import('@shellkit/contracts').Channel} channel - Transport.
     */
    registerChannel(channel) {
      inspect("channel", channel, (item) => {
        for (const method of ["identify", "setup"])
          ensure(
            typeof item[method] === "function",
            "INVALID_CONFIGURATION",
            method + " must be a function",
          );
      });
      add(channels, channel.id, channel, "channel");
    },
  };
}
