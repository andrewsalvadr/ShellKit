// Two example agents with different access, and a channel for chatting in the terminal.
import { publicErrorCode } from "@shellkit/contracts";
import { defineAgent } from "@shellkit/sdk";
import { createInterface } from "node:readline";

export { calculator, greeter } from "./basic.js";
export { knowledgeSearch } from "./knowledge.js";
export { reporting } from "./reporting.js";

export const customer = defineAgent({
  id: "customer",
  name: "Customer",
  instructions: "Use public references for visitors.",
  aiProvider: "mock-ai",
  allowedTools: ["greeter.hello", "knowledge.search"],
  knowledgeCollections: ["public"],
  permissions: [
    "tools.execute",
    "greeter.use",
    "knowledge.search",
    "knowledge.public.read",
  ],
});

export const business = defineAgent({
  id: "business",
  name: "Business",
  instructions: "Use approved internal sources and calculate with tools.",
  aiProvider: "mock-ai",
  allowedTools: ["calculator.add", "knowledge.search"],
  knowledgeCollections: ["public", "internal"],
  permissions: [
    "tools.execute",
    "calculator.execute",
    "knowledge.search",
    "knowledge.public.read",
    "knowledge.internal.read",
  ],
});

/**
 * Create a channel for chatting in the terminal.
 * @param {string} agentId - Agent that answers.
 * @param {import('@shellkit/contracts').Principal} principal - Person at the keyboard.
 * @param {NodeJS.ReadableStream} [input] - Where the text comes from.
 * @param {Function} [write] - Where replies are printed.
 * @returns {import('@shellkit/contracts').Channel} Channel for registerChannel.
 */
export function consoleChannel(
  agentId,
  principal,
  input = process.stdin,
  write = console.log,
) {
  /** @type {import('node:readline').Interface|undefined} */
  let reader;
  return {
    id: "console",
    /** Recognize only the local user. */
    identify: (id) => (id === "local" ? principal : undefined),
    /**
     * Send each typed line to the agent and print the reply.
     * @param {Function} receive - Sends a message to the runtime.
     */
    setup(receive) {
      reader = createInterface({ input });
      reader.on("line", async (message) => {
        try {
          write(
            await receive({
              externalId: "local",
              conversationId: "terminal",
              agentId,
              message,
            }),
          );
        } catch (error) {
          write({ error: publicErrorCode(error) });
        }
      });
    },

    /** Stop reading from the terminal. */
    dispose: () => reader?.close(),
  };
}
