// Copy block definitions, so a later change to the original has no effect.

/**
 * Copy a tool, event handler or scheduled task. The function itself is shared,
 * but its settings and permissions are copied.
 * @template {{handler:Function}} T
 * @param {T} definition - Tool, event handler or scheduled task.
 * @returns {T} Copy that belongs to this runtime.
 */
export function copyOperation(definition) {
  const { handler, ...settings } = definition;
  return /** @type {T} */ ({ ...structuredClone(settings), handler });
}

/**
 * Copy a module, so one definition can be used safely by several runtimes.
 * @param {import('@shellkit/contracts').Module} definition - Checked module.
 * @returns {import('@shellkit/contracts').Module} Copy that belongs to this runtime.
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
