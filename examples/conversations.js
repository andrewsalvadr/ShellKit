// One verified user opens two separate threads with the same ID in two host interfaces.
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import { mockAI } from "@shellkit/testing";

const shell = createShellKit();

const principal = {
  id: "local",
  permissions: ["agents.invoke", "agents.guide"],
};

shell.registerAdapter(
  mockAI(({ messages }) => {
    const previous = messages.at(-3);
    return {
      type: "final",
      text: previous
        ? "Previous message: " + previous.text
        : "New conversation",
    };
  }),
);

shell.registerAgent({
  id: "guide",
  name: "Guide",
  aiProvider: "mock-ai",
  instructions: "Recall one previous user message.",
  allowedTools: [],
  permissions: [],
  limits: { maxHistoryTurns: 1 },
});

/**
 * Select the interface on the server, independently of the incoming text.
 * @param {string} conversationScope - Host-owned interface name.
 * @param {string} message - Example user input.
 * @returns {Promise<string | undefined>} Reply from the mock provider.
 */
async function ask(conversationScope, message) {
  const reply = await shell.invokeAgent("guide", message, {
    principal,
    conversationScope,
    conversationId: "thread-1",
  });

  console.log(conversationScope, reply.text);
  return reply.text;
}

await shell.start();

try {
  assert.equal(await ask("dashboard", "Show my report"), "New conversation");
  assert.equal(await ask("inbox", "Open my messages"), "New conversation");
  assert.equal(
    await ask("dashboard", "What did I ask?"),
    "Previous message: Show my report",
  );

  assert.equal(
    await ask("inbox", "What did I ask?"),
    "Previous message: Open my messages",
  );
} finally {
  await shell.stop();
}
