// Keep history, chat memory and duplicate keys across a restart with Node's built-in SQLite.
// Node 22 prints an ExperimentalWarning for this module. ShellKit itself does not need it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createShellKit } from "@shellkit/core";
import { calculator } from "@shellkit/examples";
import { mockAI } from "@shellkit/testing";

/**
 * Implement the synchronous storage contract with one key and value table.
 * @param {string} file - Database path owned by one running host.
 * @returns {{storage:import("@shellkit/contracts").Storage,close:()=>void}} Adapter and its cleanup.
 */
function sqliteStorage(file) {
  const database = new DatabaseSync(file);
  database.exec(
    "CREATE TABLE IF NOT EXISTS records (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  );

  const select = database.prepare("SELECT value FROM records WHERE key = ?");
  const upsert = database.prepare(
    "INSERT INTO records VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );

  const remove = database.prepare("DELETE FROM records WHERE key = ?");
  return {
    storage: {
      /** Read one record, or undefined if it does not exist. */
      get(key) {
        const row = select.get(key);
        return row && JSON.parse(String(row.value));
      },

      /** Save one record as JSON text. */
      set(key, value) {
        upsert.run(key, JSON.stringify(value));
      },

      /** Remove one record. */
      delete(key) {
        remove.run(key);
      },
    },

    /** Close the database file. */
    close: () => database.close(),
  };
}

const principal = {
  id: "owner",
  permissions: [
    "tools.execute",
    "calculator.execute",
    "agents.invoke",
    "agents.guide",
    "executions.read",
  ],
};

/**
 * Simulate one process lifetime against the same database file.
 * @param {string} file - Shared database path.
 * @param {(shell:ReturnType<typeof createShellKit>)=>Promise<void>} work - Calls made while running.
 */
async function runOnce(file, work) {
  const { storage, close } = sqliteStorage(file);
  const shell = createShellKit({ storage });
  shell.registerModule(calculator);
  shell.registerAdapter(
    mockAI(({ messages }) => ({
      type: "final",
      text: "You started with: " + messages[0].text,
    })),
  );

  shell.registerAgent({
    id: "guide",
    name: "Guide",
    instructions: "Recall the first message.",
    aiProvider: "mock-ai",
    allowedTools: [],
    permissions: [],
  });

  try {
    await shell.start();
    await work(shell);
  } finally {
    // The host owns this database, so close it after the runtime has drained.
    await shell.stop();
    close();
  }
}

const directory = mkdtempSync(join(tmpdir(), "shellkit-storage-"));
const file = join(directory, "shellkit.db");
const input = { a: 2, b: 3 };
const keyed = { principal, idempotencyKey: "sum-1" };
const chat = { principal, conversationId: "thread-1" };

try {
  await runOnce(file, async (shell) => {
    await shell.executeTool("calculator.add", input, keyed);
    await shell.invokeAgent("guide", "Plan my week", chat);
    console.log("Before restart:", shell.history(principal).length, "records");
  });

  await runOnce(file, async (shell) => {
    assert.equal(shell.history(principal).length, 2);
    await assert.rejects(shell.executeTool("calculator.add", input, keyed), {
      code: "DUPLICATE_ACTION",
    });

    const { text } = await shell.invokeAgent("guide", "What was first?", chat);
    assert.equal(text, "You started with: Plan my week");
    console.log("After restart:", text);
    console.log("Repeated key: DUPLICATE_ACTION");
  });
} finally {
  // Remove only this example's private temporary directory.
  rmSync(directory, { recursive: true, force: true });
}
