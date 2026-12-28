// The same principal asks two profiles for reference text. No live model is used.
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import {
  customer,
  business,
  greeter,
  calculator,
  knowledgeSearch,
} from "@shellkit/examples";
import { mockKnowledge } from "@shellkit/testing";

const shell = createShellKit();
shell.registerModule(greeter);
shell.registerModule(calculator);
shell.registerTool(knowledgeSearch);

shell.registerAdapter(
  mockKnowledge([
    {
      collection: "public",
      sourceId: "faq",
      title: "FAQ",
      text: "Hours are posted weekly.",
    },
    {
      collection: "internal",
      sourceId: "rota",
      title: "Roster",
      text: "Hours change on Friday.",
    },
  ]),
);

/** @type {import('@shellkit/contracts').AI} */
const service = {
  /** Pretend to be a model. Search first, then repeat what was found. */
  generate: ({ results, messages }) =>
    results.length
      ? { type: "final", text: JSON.stringify(results[0].output) }
      : {
          type: "tool",
          tool: "knowledge.search",
          input: { query: "Hours", collection: messages.at(-1)?.text },
        },
};

shell.registerAdapter({ id: "local", capability: "ai.local", service });

for (const agent of [customer, business])
  shell.registerAgent({ ...agent, aiProvider: "local" });

await shell.start();

const options = {
  principal: {
    id: "owner",
    permissions: [
      "agents.invoke",
      "agents.customer",
      "agents.business",
      ...business.permissions,
    ],
  },
};

await assert.rejects(shell.invokeAgent("customer", "internal", options), {
  code: "PERMISSION_DENIED",
});

console.log((await shell.invokeAgent("customer", "public", options)).text);
console.log((await shell.invokeAgent("business", "internal", options)).text);
await shell.stop();
