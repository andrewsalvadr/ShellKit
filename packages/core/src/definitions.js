// Copy declarative settings per registration while preserving trusted executable hooks.

/**
 * Keep the callback itself but detach its schemas, permissions and other data.
 * @template {{handler:Function}} T
 * @param {T} definition - Tool, event handler or scheduled task.
 * @returns {T} A runtime-owned declaration.
 */
export function copyOperation(definition) {
  const { handler, ...settings } = definition;
  return /** @type {T} */ ({ ...structuredClone(settings), handler });
}

/**
 * Separate executable hooks before cloning a manifest. A host may reuse the
 * original manifest for another runtime without changing this registration.
 * @param {import('@shellkit/contracts').Module} definition - Validated module.
 * @returns {import('@shellkit/contracts').Module} Independent manifest.
 */
export function copyModule(definition) {
  const {
    setup,
    dispose,
    tools = [],
    schedules = [],
    eventHandlers = [],
    ...settings
  } = definition;
  return {
    ...structuredClone(settings),
    setup,
    dispose,
    tools: tools.map(copyOperation),
    schedules: schedules.map(copyOperation),
    eventHandlers: eventHandlers.map(copyOperation),
  };
}
