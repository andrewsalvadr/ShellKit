// Build different applications from one shelf of blocks. Only the selection changes, never core.
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import {
  calculator,
  customer,
  business,
  greeter,
  knowledgeSearch,
  reporting,
} from "@shellkit/examples";
import {
  manualClock,
  mockAI,
  mockKnowledge,
  mockMessaging,
} from "@shellkit/testing";

/** @typedef {ReturnType<typeof createShellKit>} Shell */

// Each entry plugs one block into a host. Factories give every host its own state.
/** @type {Record<string,(shell:Shell)=>void>} */
const shelf = {
  greeter: (shell) => shell.registerModule(greeter),
  calculator: (shell) => shell.registerModule(calculator),
  reporting: (shell) => shell.registerModule(reporting),
  localRows: (shell) =>
    shell.registerAdapter({
      id: "local-rows",
      capability: "records.read",
      service: { list: () => ["one", "two"] },
    }),
  companyRows: (shell) =>
    shell.registerAdapter({
      id: "company-rows",
      capability: "records.read",
      service: { list: async () => ["one", "two", "three"] },
    }),
  messaging: (shell) => shell.registerAdapter(mockMessaging()),
  ai: (shell) => shell.registerAdapter(mockAI()),
  handbook: (shell) => {
    shell.registerAdapter(mockKnowledge([]));
    shell.registerTool(knowledgeSearch);
  },
  customer: (shell) => shell.registerAgent(customer),
  business: (shell) => shell.registerAgent(business),
};

/**
 * Assemble one application from shelf names and settings.
 * @param {string[]} blocks - Shelf entries to register.
 * @param {import("@shellkit/core").Configuration} [configuration] - Switches and module settings.
 * @returns {Shell} Host that has not started.
 */
function build(blocks, configuration) {
  const shell = createShellKit({ configuration, clock: manualClock() });
  for (const name of blocks) shelf[name](shell);
  return shell;
}

const assistantBlocks = [
  "greeter",
  "calculator",
  "ai",
  "handbook",
  "customer",
  "business",
];

/** @type {[string,string[],import("@shellkit/core").Configuration?][]} */
const applications = [
  ["Report timer, no AI or chat", ["reporting", "localRows"]],
  ["Same report, other provider", ["reporting", "companyRows", "messaging"]],
  ["Two assistants, no reports", assistantBlocks],
  [
    "Public assistant only",
    assistantBlocks,
    {
      modules: { calculator: { enabled: false } },
      agents: { business: { enabled: false } },
    },
  ],
];

for (const [title, blocks, configuration] of applications) {
  const shell = build(blocks, configuration);
  await shell.start();
  try {
    const { modules, agents, tasks } = shell.inspect();
    console.log("\n" + title);
    console.log("  modules:", modules.join(", ") || "none");
    console.log("  agents: ", agents.join(", ") || "none");
    console.log("  tasks:  ", tasks.join(", ") || "none");
    if (tasks.length) {
      const principal = {
        id: "owner",
        permissions: ["tools.execute", "reporting.read"],
      };

      const { output } = await shell.executeTool(
        "reporting.generate",
        {},
        { principal },
      );

      console.log("  report: ", output.count, "records");
    }
  } finally {
    await shell.stop();
  }
}

// Ask what a block supports before unplugging it.
const complete = build(assistantBlocks);

const affected = complete
  .connections()
  .filter(({ provider, optional }) => provider === "calculator" && !optional);

console.log("\nRemoving calculator affects:");

for (const { type, id, needs } of affected)
  console.log("  " + type, id, "needs", needs);

await complete.stop();

// Removing it anyway fails before anything starts, and says what to change.
const broken = build(assistantBlocks, {
  modules: { calculator: { enabled: false } },
});

assert.throws(broken.validate, (error) => {
  assert(error instanceof Error);
  console.log("\nExpected error:", error.message);
  return /module calculator is disabled/.test(error.message);
});

await broken.stop();
