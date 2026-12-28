// Helpers for defining blocks. They catch mistakes early and give hints in your editor.
import {
  blockName,
  checks,
  ensure,
  explain,
  validator,
} from "@shellkit/contracts";

/**
 * Check that a field contains a function and name the field if it does not.
 * @param {any} definition - Block being checked.
 * @param {string} key - Name of the field.
 * @param {boolean} [optional] - True if the field may be missing.
 */
function checkFunction(definition, key, optional = false) {
  ensure(
    typeof definition[key] === "function" ||
      (optional && definition[key] === undefined),
    "INVALID_CONFIGURATION",
    key + " must be a function",
  );
}

/**
 * Check a tool definition where you write it. Your editor also shows the
 * available fields.
 * @param {import('@shellkit/contracts').Tool} tool - Tool definition.
 * @returns {import('@shellkit/contracts').Tool} The same definition.
 */
export function defineTool(tool) {
  return explain(blockName("tool", tool), () => {
    checks.tool(tool);
    checkFunction(tool, "handler");
    ensure(
      !tool.retries || tool.sideEffect === "read-only" || tool.idempotent,
      "INVALID_CONFIGURATION",
      "retries could repeat a write. Set idempotent to true only if the destination ignores a repeated idempotencyKey",
    );

    explain("inputSchema", () => validator(tool.inputSchema));
    const { outputSchema } = tool;
    if (outputSchema) explain("outputSchema", () => validator(outputSchema));
    return tool;
  });
}

/**
 * Check a module definition, including its tools, event handlers and
 * schedules.
 * @param {import('@shellkit/contracts').Module} definition - Module definition.
 * @returns {import('@shellkit/contracts').Module} The same definition.
 */
export function defineModule(definition) {
  return explain(blockName("module", definition), () => {
    checks.module(definition);
    const { tools = [], eventHandlers = [], schedules = [] } = definition;
    tools.forEach(defineTool);
    for (const [kind, items] of [
      ["event handler", eventHandlers],
      ["schedule", schedules],
    ])
      for (const item of /** @type {{id:string}[]} */ (items))
        explain(blockName(String(kind), item), () =>
          checkFunction(item, "handler"),
        );

    checkFunction(definition, "setup", true);
    checkFunction(definition, "dispose", true);
    return definition;
  });
}

/**
 * Check an agent definition. Whether its tools exist is checked later, at
 * startup.
 * @param {import('@shellkit/contracts').Agent} agent - Agent definition.
 * @returns {import('@shellkit/contracts').Agent} The same definition.
 */
export function defineAgent(agent) {
  return explain(blockName("agent", agent), () => {
    checks.agent(agent);
    return agent;
  });
}

/**
 * Check the parts that every provider needs: an ID, its main function and an
 * optional cleanup.
 * @param {string} kind - Provider type for the error message.
 * @param {any} provider - Value from the host, which may be wrong.
 * @param {string} method - Name of the main function.
 */
function checkProvider(kind, provider, method) {
  explain(blockName(kind, provider), () => {
    ensure(
      provider && typeof provider === "object",
      "INVALID_CONFIGURATION",
      "must be object",
    );

    explain("id", () => checks.id(provider.id));
    checkFunction(provider, method);
    checkFunction(provider, "dispose", true);
  });
}

/**
 * Create an adapter for an AI model. The capability name comes from the ID, so
 * the name used by agents always matches.
 * @param {import('@shellkit/contracts').AIProvider} provider - ID, generate function and optional cleanup.
 * @returns {import('@shellkit/contracts').Adapter & {service:import('@shellkit/contracts').AI}} Adapter for registerAdapter.
 */
export function defineAIProvider(provider) {
  checkProvider("AI provider", provider, "generate");
  const { id, generate, dispose } = provider;
  return {
    id,
    capability: "ai." + id,
    service: { generate: generate.bind(provider) },
    dispose: dispose?.bind(provider),
  };
}

/**
 * Create an adapter that searches documents. Your search function receives who
 * is asking, but no other services.
 * @param {import('@shellkit/contracts').KnowledgeProvider} provider - ID, search function and optional cleanup.
 * @returns {import('@shellkit/contracts').Adapter & {service:import('@shellkit/contracts').Knowledge}} Adapter for registerAdapter.
 */
export function defineKnowledgeProvider(provider) {
  checkProvider("knowledge provider", provider, "search");
  const { id, search, dispose } = provider;
  return {
    id,
    capability: "knowledge.search",
    service: {
      /** Call your search function with a copy of the caller's identity. */
      search(
        input,
        { principal, agentId, collections, correlationId, signal },
      ) {
        return search.call(provider, input, {
          principal: structuredClone(principal),
          agentId,
          collections: [...collections],
          correlationId,
          signal,
        });
      },
    },
    dispose: dispose?.bind(provider),
  };
}
