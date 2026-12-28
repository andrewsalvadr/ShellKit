// Remember chat messages for each user, agent and interface. Only complete turns are saved.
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
 * Build the storage key for one conversation. It includes the user, agent and
 * interface, so their messages never mix.
 * @param {string} agentId - Agent ID.
 * @param {any} scope - Details of this call, such as the caller, agent, IDs and cancellation signal.
 * @returns {string} Key without any message text.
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
 * Create the function that remembers chat messages.
 * @param {import('@shellkit/contracts').Storage} storage - Checked storage.
 * @returns Function that runs one chat turn and saves it only after a complete reply.
 */
export function conversations(storage) {
  const busy = new Set();

  /**
   * Load earlier messages of a conversation. If the permissions changed since
   * then, the old messages are deleted, because they may contain data the
   * caller can no longer see.
   * @param {string} key - Key of the conversation.
   * @param {string[]} permissions - Permissions that apply now, in sorted order.
   * @param {number} limit - Largest number of earlier turns to load.
   * @returns {{user:string,assistant:string}[]} Earlier questions and answers.
   */
  function load(key, permissions, limit) {
    /** @type {any} */
    const record = storage.get(key);
    if (record === undefined) return [];
    validateHistory(record, "INVALID_CONVERSATION");
    ensure(record.thread === key, "INVALID_CONVERSATION");
    if (
      record.permissions.length !== permissions.length ||
      permissions.some((grant, index) => grant !== record.permissions[index])
    ) {
      storage.delete(key);
      return [];
    }

    return record.turns.slice(-limit);
  }

  /**
   * Run one chat turn. Only one turn per conversation can run at a time. Calls
   * without a conversation ID are not remembered.
   * @param {import('@shellkit/contracts').Agent} agent - Agent that answers.
   * @param {any} scope - Details of this call, such as the caller, agent, IDs and cancellation signal.
   * @param {string[]} grants - Permissions that the caller and the agent share.
   * @param {string} message - Checked text from the user.
   * @param {(messages:{role:string,text:string}[])=>any} run - Asks the model, given all messages.
   * @returns {Promise<any>} Reply text, or an approval ID when a person must decide first.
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
