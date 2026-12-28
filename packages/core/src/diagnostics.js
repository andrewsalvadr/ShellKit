// Turn validation failures into messages that name the block to fix.
import { ensure, ShellKitError } from "@shellkit/contracts";

/**
 * Add the affected block to a validation message. Host mistakes are otherwise
 * hard to find because a schema only knows the value it checked.
 * @template T
 * @param {string} subject - Block being checked, such as "module reporting".
 * @param {()=>T} check - Validation that may throw.
 * @returns {T} Result of the check.
 */
export function explain(subject, check) {
  try {
    return check();
  } catch (error) {
    if (!(error instanceof ShellKitError)) throw error;
    const reason = error.message === error.code ? "is invalid" : error.message;
    throw new ShellKitError(error.code, subject + ": " + reason);
  }
}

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
