// Keep adapter mistakes at one boundary. The rest of core reads and writes plain records.
import { ensure, ShellKitError } from "@shellkit/contracts";

/**
 * Wrap host storage so failures have one safe code. The original error stays
 * in cause for trusted logs, because it can contain private paths or hosts.
 * @param {import('@shellkit/contracts').Storage} storage - Host adapter or Map.
 * @returns {import('@shellkit/contracts').Storage} Checked synchronous storage.
 */
export function guardStorage(storage) {
  /**
   * Run one adapter method and refuse promises. An unfinished write must never
   * look like a completed duplicate claim.
   * @param {'get'|'set'|'delete'} method - Adapter operation.
   * @param {any[]} args - Key and optional value.
   * @returns {any} Adapter result.
   */
  function call(method, ...args) {
    let result;
    try {
      result = /** @type {any} */ (storage)[method](...args);
    } catch (cause) {
      const error = new ShellKitError(
        "STORAGE_ERROR",
        "storage." + method + " failed",
      );
      error.cause = cause;
      throw error;
    }
    if (typeof result?.then === "function") {
      // Its own rejection is irrelevant once the adapter itself is refused.
      Promise.resolve(result).catch(() => {});
      ensure(
        false,
        "INVALID_CONFIGURATION",
        "storage." + method + " must be synchronous",
      );
    }
    return result;
  }
  return {
    // Databases often return null for a missing row.
    get: (key) => call("get", key) ?? undefined,
    set: (key, value) => void call("set", key, value),
    delete: (key) => void call("delete", key),
  };
}

/**
 * Keep a bounded execution log. A log failure must not change the outcome of
 * work that already ran, so it is reported to the host instead of the caller.
 * @param {import('@shellkit/contracts').Storage} storage - Checked storage.
 * @param {{enabled:boolean,retention:number,onError?:(error:unknown)=>void}} options - Host settings.
 * @returns Reader and safe writer.
 */
export function historyLog(storage, { enabled, retention, onError }) {
  let warned = false;

  /** Read completed records, newest first. @returns {any[]} */
  function list() {
    const entries = storage.get("history") ?? [];
    ensure(
      Array.isArray(entries),
      "STORAGE_ERROR",
      "Stored history is not a list",
    );
    return entries;
  }

  /**
   * Tell the host about a lost record. Without a callback, warn once without
   * details, so logs do not receive private storage diagnostics.
   * @param {unknown} error - Storage or clock failure.
   */
  function report(error) {
    if (onError) {
      try {
        onError(error);
        return;
      } catch {
        // A broken reporter must not change the outcome either. Use the warning.
      }
    }
    if (warned) return;
    warned = true;
    process.emitWarning("ShellKit could not save execution history", {
      code: "SHELLKIT_HISTORY",
    });
  }

  return {
    list,
    /**
     * Save one finished record.
     * @param {()=>object} finish - Completes the record, including its end time.
     */
    save(finish) {
      try {
        const entry = finish();
        if (enabled)
          storage.set("history", [entry, ...list()].slice(0, retention));
      } catch (error) {
        report(error);
      }
    },
  };
}
