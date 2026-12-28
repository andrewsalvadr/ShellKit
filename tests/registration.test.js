// Test portability through public registration calls, including broken replacement services.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import { fields } from "@shellkit/contracts";
import { knowledgeSearch, reporting } from "@shellkit/examples";
import { manualClock } from "@shellkit/testing";

test("validation identifies a service with a missing or non-callable method", async () => {
  const shell = createShellKit();
  shell.registerModule(reporting);
  shell.registerAdapter({
    id: "broken",
    capability: "records.read",
    service: { list: [] },
  });

  assert.throws(shell.validate, {
    code: "INVALID_CAPABILITY",
    message: "reporting requires list() on records.read from broken",
  });

  await assert.rejects(shell.start(), { code: "INVALID_CAPABILITY" });
  assert.equal(shell.health().state, "created");
  await shell.stop();
});

test("an optional provider can be omitted, but must satisfy the contract when present", async () => {
  const shell = createShellKit();
  shell.registerModule(reporting);
  shell.registerAdapter({
    id: "rows",
    capability: "records.read",
    service: { list: () => [] },
  });

  assert.doesNotThrow(shell.validate);
  shell.registerAdapter({
    id: "wrong",
    capability: "messaging.send",
    service: {},
  });

  assert.throws(
    shell.validate,
    /reporting requires send\(\) on messaging.send from wrong/,
  );

  await shell.stop();
});

test("invalid module exports roll back before dependent setup", async () => {
  const shell = createShellKit();
  const calls = [];
  shell.registerModule({
    ...reporting,
    setup() {
      calls.push("consumer");
    },
  });

  shell.registerModule({
    id: "rows",
    name: "Records",
    version: "0.1.0",
    provides: ["records.read"],
    setup() {
      calls.push("provider");
      return { "records.read": {} };
    },

    dispose() {
      calls.push("disposed");
    },
  });

  assert.doesNotThrow(shell.validate);
  await assert.rejects(shell.start(), { code: "INVALID_CAPABILITY" });
  assert.deepEqual(calls, ["provider", "disposed"]);
  assert.equal(shell.health().state, "stopped");
});

test("a standalone tool can use a class method supplied by a module", async () => {
  class References {
    /** Return no matches for this fixture. */
    search() {
      return [];
    }
  }

  const shell = createShellKit();
  shell.registerTool(knowledgeSearch);
  shell.registerModule({
    id: "index",
    name: "Index",
    version: "0.1.0",
    provides: ["knowledge.search"],
    setup: () => ({ "knowledge.search": new References() }),
  });

  await shell.start();
  const principal = {
    id: "reader",
    permissions: ["tools.execute", "knowledge.search", "knowledge.public.read"],
  };

  const result = await shell.executeTool(
    "knowledge.search",
    { query: "hours", collection: "public" },
    { principal },
  );

  assert.deepEqual(result.output, []);
  await shell.stop();
});

test("method declarations reject duplicates and empty lists", () => {
  const shell = createShellKit();
  for (const methods of [[], ["list", "list"], [""], "list"]) {
    assert.throws(
      () =>
        shell.registerModule({
          ...reporting,
          requires: [{ capability: "records.read", methods }],
        }),
      { code: "INVALID_CONFIGURATION" },
    );
  }
});

test("reusing a host manifest cannot rewrite another host's access rules or task identity", async () => {
  const clock = manualClock();
  const first = createShellKit({ clock }),
    second = createShellKit();
  const grants = ["tools.execute"];
  const tool = {
    id: "demo.read",
    name: "Read",
    description: "Check access",
    requiredPermissions: ["private.read"],
    inputSchema: fields({ value: { type: "number" } }),
    sideEffect: "read-only",
    handler: (input) => input.value,
  };

  const manifest = {
    id: "demo",
    name: "Demo",
    version: "0.1.0",
    tools: [tool],
    schedules: [
      {
        id: "job",
        intervalMs: 10,
        principal: { id: "timer", permissions: grants },
        handler: (ctx) => ctx.executeTool(tool.id, { value: 1 }),
      },
    ],
  };

  first.registerModule(manifest);
  tool.requiredPermissions[0] = "public.read";
  tool.inputSchema.properties.value.type = "string";
  grants.push("schedules.run", "public.read");
  second.registerTool(tool);
  await first.start();
  await second.start();
  const options = {
    principal: {
      id: "guest",
      permissions: ["tools.execute", "public.read", "executions.read"],
    },
  };

  await assert.rejects(first.executeTool(tool.id, { value: 1 }, options), {
    code: "PERMISSION_DENIED",
  });

  tool.requiredPermissions.length = 0;
  await assert.rejects(
    second.executeTool(
      tool.id,
      { value: "test" },
      { principal: { id: "guest", permissions: ["tools.execute"] } },
    ),
    { code: "PERMISSION_DENIED" },
  );

  assert.equal(
    (await second.executeTool(tool.id, { value: "test" }, options)).output,
    "test",
  );

  const reader = {
    principal: { id: "staff", permissions: ["tools.execute", "private.read"] },
  };

  assert.equal(
    (await first.executeTool(tool.id, { value: 1 }, reader)).output,
    1,
  );

  await clock.advance(10);
  const [task] = first.history(options.principal);
  assert.equal(task.kind, "schedule");
  assert.equal(task.status, "denied");
  await first.stop();
  await second.stop();
});
