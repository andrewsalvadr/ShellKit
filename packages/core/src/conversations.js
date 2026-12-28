// Serialize turns within one authorized thread. Store only complete user/assistant pairs.
import {
  checks,
  ensure,
  fields,
  identifier,
  label,
  validator,
} from "@shellkit/contracts";

const validateHistory = validator(
  fields({
    thread: { type: "string" },
    permissions: { type: "array", items: identifier, uniqueItems: true },
    turns: {
      type: "array",
      maxItems: 100,
      items: fields({ user: label, assistant: label }),
    },
  }),
);

/**
 * Keep transport names separate from host-defined scopes, even when their text matches.
 * @param {string} agentId - Selected profile.
 * @param {any} scope - Verified execution identity and host routing metadata.
 * @returns {string} Storage key containing no message text.
 */
function threadKey(agentId, scope) {
  const origin =
    scope.source === undefined
      ? ["host", scope.conversationScope ?? null]
      : ["channel", scope.source];
  return JSON.stringify([
    "chat-v2",
    origin,
    agentId,
    scope.principal.id,
    scope.conversationId,
  ]);
}

/**
 * Build an instance-local lock for each active conversation.
 * @param {import('@shellkit/contracts').Storage} storage - Host-owned synchronous records.
 * @returns A function that runs one turn and commits only a completed reply.
 */
export function conversations(storage) {
  const busy = new Set();
  /**
   * Restore only messages authorized for the current effective grants. Discard
   * the previous history on a grant change, even if the new turn then fails.
   * @param {string} key - Scoped thread key.
   * @param {string[]} permissions - Sorted effective grants.
   * @param {number} limit - Number of complete prior turns.
   * @returns {{user:string,assistant:string}[]} Validated pairs.
   */
  function load(key, permissions, limit) {
    const record = storage.get(key);
    if (record === undefined) return [];
    validateHistory(record, "INVALID_CONVERSATION");
    ensure(record.thread === key, "INVALID_CONVERSATION");
    if (
      record.permissions.length !== permissions.length ||
      record.permissions.some((grant, index) => grant !== permissions[index])
    ) {
      storage.delete(key);
      return [];
    }
    return record.turns.slice(-limit);
  }

  /**
   * Run the provider loop under a thread lock. Stateless calls need no lock.
   * @param {import('@shellkit/contracts').Agent} agent - Selected profile.
   * @param {any} scope - Verified caller and transport.
   * @param {string[]} grants - Intersection of profile and caller permissions.
   * @param {string} message - Validated user text.
   * @param {Function} run - Bounded orchestration callback.
   * @returns {Promise<any>} Final response or pending approval.
   */
  return async function turn(agent, scope, grants, message, run) {
    const { conversationId, conversationScope } = scope;
    if (conversationId !== undefined)
      checks.id(conversationId, "INVALID_INPUT");
    if (conversationScope !== undefined)
      checks.id(conversationScope, "INVALID_INPUT");
    const limit = agent.limits?.maxHistoryTurns ?? 10;
    const current = { role: "user", text: message };
    if (!conversationId || limit === 0) return run([current]);

    const key = threadKey(agent.id, scope);
    ensure(!busy.has(key), "CONVERSATION_BUSY");
    busy.add(key);
    try {
      const permissions = [...grants].sort();
      const turns = load(key, permissions, limit);
      const messages = turns.flatMap(({ user, assistant }) => [
        { role: "user", text: user },
        { role: "assistant", text: assistant },
      ]);
      const result = await run([...messages, current]);
      if (result.text !== undefined) {
        turns.push({ user: message, assistant: result.text });
        storage.set(key, {
          thread: key,
          permissions,
          turns: turns.slice(-limit),
        });
      }
      return result;
    } finally {
      busy.delete(key);
    }
  };
}
