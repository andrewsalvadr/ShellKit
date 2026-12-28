// Reference agents and a console transport for trusted local development.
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
 * Bind the local terminal to one trusted principal.
 * @param {string} agentId - Fixed route.
 * @param {import('@shellkit/contracts').Principal} principal - Local identity.
 * @param {NodeJS.ReadableStream} [input] - Text input.
 * @param {Function} [write] - Reply sink.
 * @returns {import('@shellkit/contracts').Channel}
 */
export function consoleChannel(
  agentId,
  principal,
  input = process.stdin,
  write = console.log,
) {
  let reader;
  return {
    id: "console",
    identify: (id) => (id === "local" ? principal : undefined),
    /**
     * Read lines and deliver normalized replies.
     * @param {Function} receive - Runtime callback.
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
    dispose: () => reader?.close(),
  };
}
