// Find setup mistakes early and explain them clearly.
import { ensure } from "@shellkit/contracts";

/**
 * Store a block under its ID and refuse a second block with the same ID.
 * @param {Map<string,any>} registry - List that receives the block.
 * @param {string} id - Block ID.
 * @param {any} value - Block to store.
 * @param {string} kind - Block type for the error message.
 */
export function add(registry, id, value, kind) {
  ensure(
    !registry.has(id),
    "DUPLICATE_REGISTRATION",
    kind + " " + id + " is already registered",
  );

  registry.set(id, value);
}

/**
 * Refuse misspelled settings. If a typing mistake in "policy" were ignored,
 * the host would run without its protection.
 * @param {any} settings - Value passed to createShellKit.
 */
export function checkSettings(settings) {
  const known = [
    "configuration",
    "storage",
    "clock",
    "policy",
    "summarize",
    "onHistoryError",
  ];

  ensure(
    settings && typeof settings === "object",
    "INVALID_CONFIGURATION",
    "createShellKit settings must be an object",
  );

  for (const key of Object.keys(settings))
    ensure(
      known.includes(key),
      "INVALID_CONFIGURATION",
      "unknown createShellKit setting " +
        key +
        ". Use " +
        known.join(", ") +
        ". Module, agent and channel settings belong inside configuration",
    );

  const { storage, clock } = settings;
  for (const [name, service, methods] of [
    ["storage", storage, ["get", "set", "delete"]],
    ["clock", clock, ["now", "every"]],
  ])
    for (const method of service ? methods : [])
      ensure(
        typeof service[method] === "function",
        "INVALID_CONFIGURATION",
        name + "." + method + " must be a function",
      );

  for (const name of ["policy", "summarize", "onHistoryError"])
    ensure(
      settings[name] === undefined || typeof settings[name] === "function",
      "INVALID_CONFIGURATION",
      name + " must be a function",
    );
}
