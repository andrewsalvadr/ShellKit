// Collect the blocks that the host registers. plan.js connects them later.
import { blockName, checks, ensure, explain } from "@shellkit/contracts";
import { defineTool, defineModule, defineAgent } from "@shellkit/sdk";
import { copyModule, copyOperation } from "./definitions.js";
import { add } from "./diagnostics.js";
import { buildPlan } from "./plan.js";

/**
 * Create empty lists for the blocks of one runtime.
 * @param {any} configuration - Checked host configuration.
 * @returns Functions to register blocks and connect them.
 */
export function catalog(configuration) {
  const modules = new Map(),
    tools = new Map(),
    agents = new Map(),
    channels = new Map(),
    adapters = new Map();

  /**
   * Check an adapter or channel before it is stored.
   * @param {string} kind - Block type for the error message.
   * @param {any} definition - Value from the host, which may be wrong.
   * @param {(definition:any)=>void} check - Extra rules for this block type.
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
    /**
     * Connect all enabled blocks into a new plan.
     * @returns {any}
     */
    build: () =>
      buildPlan({ modules, tools, agents, channels, adapters }, configuration),
    /**
     * Check a module, copy it and store it.
     * @param {import('@shellkit/contracts').Module} module - Module definition.
     */
    registerModule(module) {
      const copy = copyModule(defineModule(module));
      add(modules, copy.id, copy, "module");
    },

    /**
     * Check a single tool, copy it and store it.
     * @param {import('@shellkit/contracts').Tool} tool - Tool definition.
     */
    registerTool(tool) {
      const copy = copyOperation(defineTool(tool));
      add(tools, copy.id, copy, "tool");
    },

    /**
     * Check an agent, copy it and store it. Later changes to the original have
     * no effect.
     * @param {import('@shellkit/contracts').Agent} agent - Agent definition.
     */
    registerAgent(agent) {
      const copy = structuredClone(defineAgent(agent));
      add(agents, copy.id, copy, "agent");
    },

    /**
     * Check an adapter and store it.
     * @param {import('@shellkit/contracts').Adapter} adapter - Adapter definition.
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
     * Check a channel and store it. It must be able to say who sent a message.
     * @param {import('@shellkit/contracts').Channel} channel - Channel definition.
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
