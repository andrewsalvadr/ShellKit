// Definition helpers give editors context and reject malformed declarations before boot.
import { checks, ensure, validator } from "@shellkit/contracts";
/**
 * Check handler, schemas and retry safety.
 * @param {import('@shellkit/contracts').Tool} tool - Trusted operation.
 * @returns {import('@shellkit/contracts').Tool}
 */
export function defineTool(tool) {
  checks.tool(tool);
  ensure(
    typeof tool.handler === "function" &&
      (!tool.retries || tool.sideEffect === "read-only" || tool.idempotent),
  );
  validator(tool.inputSchema);
  if (tool.outputSchema) validator(tool.outputSchema);
  return tool;
}
/**
 * Check the complete manifest.
 * @param {import('@shellkit/contracts').Module} definition - Host extension.
 * @returns {import('@shellkit/contracts').Module}
 */
export function defineModule(definition) {
  checks.module(definition);
  definition.tools?.forEach(defineTool);
  for (const item of [
    ...(definition.eventHandlers ?? []),
    ...(definition.schedules ?? []),
  ])
    ensure(typeof item.handler === "function");
  for (const hook of [definition.setup, definition.dispose])
    ensure(hook === undefined || typeof hook === "function");
  return definition;
}
/**
 * Check local agent settings before resolving references.
 * @param {import('@shellkit/contracts').Agent} agent - Profile.
 * @returns {import('@shellkit/contracts').Agent}
 */
export function defineAgent(agent) {
  checks.agent(agent);
  return agent;
}

/**
 * Bind a knowledge implementation to the standard capability. Give the callback
 * only the authorization and cancellation data it needs, without the tool's services.
 * @param {import('@shellkit/contracts').KnowledgeProvider} provider - Trusted search implementation.
 * @returns {import('@shellkit/contracts').Adapter & {service:import('@shellkit/contracts').Knowledge}} Register with registerAdapter.
 */
export function defineKnowledgeProvider(provider) {
  checks.id(provider?.id);
  const { id, search, dispose } = provider;
  ensure(
    typeof search === "function" &&
      (dispose === undefined || typeof dispose === "function"),
  );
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
