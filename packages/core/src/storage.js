// Protect ShellKit from storage problems, so the other files can simply read and save records.
import { ensure, ShellKitError } from "@shellkit/contracts";

/**
 * Wrap the host's storage so every failure looks the same to the rest of
 * ShellKit. The original error stays in cause, because it can contain private
 * paths.
 * @param {import('@shellkit/contracts').Storage} storage - Storage from the host, or a Map.
 * @returns {import('@shellkit/contracts').Storage} Storage with checked results.
 */
export function guardStorage(storage) {
  /**
   * Call one storage function. A promise is refused, because an unfinished
   * write must not look like a saved record.
   * @param {'get'|'set'|'delete'} method - Storage function to call.
   * @param {any[]} args - Key and optional value.
   * @returns {any} Result from the storage.
   */
  function call(method, ...args) {
    let result;
    try {
      result = /** @type {any} */ (storage)[method](...args);
    } catch (cause) {
      throw new ShellKitError(
        "STORAGE_ERROR",
        "storage." + method + " failed",
        { cause },
      );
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
    /**
     * Read a record. Databases often return null for a missing row, so null
     * becomes undefined.
     */
    get: (key) => call("get", key) ?? undefined,
    /** Save a record. */
    set: (key, value) => void call("set", key, value),
    /** Remove a record. */
    delete: (key) => void call("delete", key),
  };
}

/**
 * Keep a limited list of finished work. If saving fails, the finished work
 * still counts as finished and the host is told separately.
 * @param {import('@shellkit/contracts').Storage} storage - Checked storage.
 * @param {{enabled:boolean,retention:number,onError?:(error:unknown)=>void}} options - Whether history is on, how many records to keep and who to tell about failures.
 * @returns Functions to list and save records.
 */
export function historyLog(storage, { enabled, retention, onError }) {
  let warned = false;

  /**
   * Read the saved records, newest first.
   * @returns {any[]}
   */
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
   * Tell the host that a record was lost. Without a callback, print one
   * warning that contains no private details.
   * @param {unknown} error - Reason the record was lost.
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
     * Save one finished record. This never throws.
     * @param {()=>object} finish - Creates the final record, including its end time.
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
