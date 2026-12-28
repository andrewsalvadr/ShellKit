// Definition helpers give editors context and reject malformed declarations before boot.
import {
  blockName,
  checks,
  ensure,
  explain,
  validator,
} from "@shellkit/contracts";

/**
 * Require a function and name the field that is wrong.
 * @param {any} definition - Block being checked.
 * @param {string} key - Field that must hold a function.
 * @param {boolean} [optional] - Whether the field may be missing.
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
 * Check handler, schemas and retry safety.
 * @param {import('@shellkit/contracts').Tool} tool - Trusted operation.
 * @returns {import('@shellkit/contracts').Tool}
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
 * Check the complete manifest.
 * @param {import('@shellkit/contracts').Module} definition - Host extension.
 * @returns {import('@shellkit/contracts').Module}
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
 * Check local agent settings before resolving references.
 * @param {import('@shellkit/contracts').Agent} agent - Profile.
 * @returns {import('@shellkit/contracts').Agent}
 */
export function defineAgent(agent) {
  return explain(blockName("agent", agent), () => {
    checks.agent(agent);
    return agent;
  });
}

/**
 * Check the parts every provider shares.
 * @param {string} kind - Readable provider type.
 * @param {any} provider - Host implementation, possibly malformed.
 * @param {string} method - Function the framework will call.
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
 * Bind a model to the name agents use in aiProvider. The helper derives the
 * capability from the ID, so the two names cannot drift apart.
 * @param {import('@shellkit/contracts').AIProvider} provider - Trusted model translation.
 * @returns {import('@shellkit/contracts').Adapter & {service:import('@shellkit/contracts').AI}} Register with registerAdapter.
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
 * Bind a knowledge implementation to the standard capability. Give the callback
 * only the authorization and cancellation data it needs, without the tool's services.
 * @param {import('@shellkit/contracts').KnowledgeProvider} provider - Trusted search implementation.
 * @returns {import('@shellkit/contracts').Adapter & {service:import('@shellkit/contracts').Knowledge}} Register with registerAdapter.
 */
export function defineKnowledgeProvider(provider) {
  checkProvider("knowledge provider", provider, "search");
  const { id, search, dispose } = provider;
  return {
    id,
    capability: "knowledge.search",
    service: {
      /** Pass through the effective identity and original cancellation signal. */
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
