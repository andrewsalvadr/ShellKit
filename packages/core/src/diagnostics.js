// Keep registration mistakes readable. Error text for single blocks comes from contracts.
import { ensure } from "@shellkit/contracts";

/**
 * Reserve a unique registry slot.
 * @param {Map} registry - Instance index.
 * @param {string} id - Lookup key.
 * @param {any} value - Trusted definition.
 * @param {string} kind - Readable registry name for the error.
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
 * Reject misspelled host settings. Ignoring one could silently run the host
 * without its policy or storage.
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
