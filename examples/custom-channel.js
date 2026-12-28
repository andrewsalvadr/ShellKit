// Connect a message inbox to an agent. The inbox is simulated inside this file.
// A real service such as Slack needs its own signature check and delivery API.
import assert from "node:assert/strict";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { publicErrorCode } from "@shellkit/contracts";
import { createShellKit } from "@shellkit/core";
import { mockAI } from "@shellkit/testing";

const secret = randomBytes(32);

/**
 * Sign the exact text that was sent, as a messaging service would.
 * @param {string} body - Serialized message.
 */
const sign = (body) => createHmac("sha256", secret).update(body).digest();

/**
 * Translate signed inbox messages into agent turns.
 * @param {Map<string,import("@shellkit/contracts").Principal>} accounts - Verified senders known to the host.
 * @param {(to:string,text:string)=>void} deliver - Sends one reply.
 * @returns Channel for registerChannel, plus the entry point the inbox calls.
 */
function inboxChannel(accounts, deliver) {
  /** @type {((message:import("@shellkit/contracts").Inbound)=>Promise<any>)|undefined} */
  let receive;
  return {
    /** @type {import("@shellkit/contracts").Channel} */
    channel: {
      id: "inbox",
      // Returning undefined refuses the sender before any model is called.
      identify: (externalId) => accounts.get(externalId),
      /** Remember how to pass messages to ShellKit. */
      setup(callback) {
        receive = callback;
      },

      /** Stop accepting messages. */
      dispose() {
        receive = undefined;
      },
    },

    /**
     * Handle one delivery from the inbox service.
     * @param {string} body - Raw text, exactly as signed.
     * @param {Buffer} signature - Signature sent with it.
     * @returns {Promise<string>} Outcome for this example's output.
     */
    async onMessage(body, signature) {
      const expected = sign(body);
      // Check the signature before trusting any field, including the sender.
      if (
        signature.length !== expected.length ||
        !timingSafeEqual(signature, expected)
      )
        return "ignored: bad signature";

      if (!receive) return "ignored: channel is closed";
      const { from, thread, text } = JSON.parse(body);
      try {
        const reply = await receive({
          agentId: "guide",
          externalId: from,
          conversationId: thread,
          message: text,
        });

        deliver(from, reply.text ?? "Waiting for review");
        return "answered";
      } catch (error) {
        // Tell the operator the category. Never send exception text to the sender.
        return "refused: " + publicErrorCode(error);
      }
    },
  };
}

const permissions = ["agents.invoke", "agents.guide"];

const accounts = new Map([
  ["maria", { id: "customer-1", permissions }],
  ["james", { id: "customer-2", permissions }],
]);

/** @type {string[]} */
const sent = [];

const { channel, onMessage } = inboxChannel(accounts, (to, text) =>
  sent.push(to + ": " + text),
);

const shell = createShellKit();
shell.registerChannel(channel);

shell.registerAdapter(
  mockAI(({ messages }) => ({
    type: "final",
    text: "Message " + (messages.length + 1) / 2 + " in this thread",
  })),
);

shell.registerAgent({
  id: "guide",
  name: "Guide",
  instructions: "Count the messages.",
  aiProvider: "mock-ai",
  allowedTools: [],
  permissions: [],
});

/**
 * Send one message the way the inbox service would.
 * @param {string} from - Claimed sender.
 * @param {string} text - Message.
 */
function post(from, text) {
  const body = JSON.stringify({ from, thread: "support", text });
  return onMessage(body, sign(body));
}

await shell.start();
console.log("maria:", await post("maria", "Hello"));
console.log("maria again:", await post("maria", "Are you open?"));
console.log("james, same thread name:", await post("james", "Hello"));
console.log("stranger:", await post("stranger", "Hello"));
const forged = JSON.stringify({ from: "maria", thread: "support", text: "Hi" });
console.log("forged:", await onMessage(forged, randomBytes(32)));
await shell.stop();
console.log("after stop:", await post("maria", "Anyone there?"));

// James has a separate history, and refused messages receive no reply.
assert.deepEqual(sent, [
  "maria: Message 1 in this thread",
  "maria: Message 2 in this thread",
  "james: Message 1 in this thread",
]);

console.log(sent.join("\n"));
