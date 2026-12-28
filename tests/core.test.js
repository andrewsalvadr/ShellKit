// Exercise public contracts as an independent host.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import { fields } from "@shellkit/contracts";

const principal = {
  id: "user",
  permissions: [
    "tools.execute",
    "demo.use",
    "approvals.resolve",
    "executions.read",
  ],
};

const options = { principal };

const tool = {
  id: "demo.echo",
  name: "Echo",
  description: "Repeat text",
  inputSchema: fields({ text: { type: "string" } }),
  requiredPermissions: ["demo.use"],
  sideEffect: "read-only",
  handler: (input) => input,
};

const module = { id: "demo", name: "Example", version: "0.1.0", tools: [tool] };

test("config and registration, omitted modules and independent instances", async () => {
  assert.throws(() => createShellKit({ configuration: { timezone: "bad" } }));
  assert.throws(
    () =>
      createShellKit({
        configuration: { modules: { missing: {} } },
      }).validate(),
    { code: "MODULE_NOT_FOUND" },
  );

  const a = createShellKit(),
    b = createShellKit({
      configuration: { modules: { demo: { enabled: false } } },
    });

  a.registerModule(module);
  b.registerModule(module);
  assert.throws(() => a.registerModule(module), {
    code: "DUPLICATE_REGISTRATION",
  });

  assert.throws(() => a.registerTool({}), { code: "INVALID_CONFIGURATION" });
  await a.start();
  await b.start();
  assert.deepEqual(b.inspect().tools, []);
  await assert.rejects(b.executeTool(tool.id, {}, options), {
    code: "TOOL_NOT_FOUND",
  });

  assert.deepEqual(a.history(principal), []);
  assert.throws(() => a.registerTool(tool));
  await a.stop();
  await b.stop();
});

test("required config and dependency cycles fail before setup", () => {
  const a = createShellKit();
  a.registerModule({
    ...module,
    configSchema: fields({ key: { type: "string" } }),
  });

  assert.throws(a.validate);
  const b = createShellKit();
  b.registerModule({
    ...module,
    requires: [{ capability: "x" }],
    provides: ["y"],
  });

  assert.throws(b.validate, /demo requires x/);
  b.registerModule({
    ...module,
    id: "other",
    tools: [],
    requires: [{ capability: "y" }],
    provides: ["x"],
  });

  assert.throws(b.validate, { code: "DEPENDENCY_CYCLE" });
});

test("setup order, optional capability and rollback", async () => {
  const a = createShellKit(),
    seen = [];
  a.registerModule({
    ...module,
    requires: [{ capability: "x" }, { capability: "y", optional: true }],
    setup({ dependencies }) {
      assert.equal(dependencies.x, 42);
      throw Error("rollback");
    },
  });

  a.registerModule({
    ...module,
    id: "other",
    tools: [],
    provides: ["x"],
    setup() {
      return { x: 42 };
    },

    dispose() {
      seen.push("disposed");
    },
  });

  await assert.rejects(a.start(), /rollback/);
  assert.deepEqual(seen, ["disposed"]);
  assert.equal(a.health().state, "stopped");
});

test("permissions, schema, failure and output checks", async () => {
  const a = createShellKit();
  a.registerTool(tool);
  a.registerTool({ ...tool, id: "demo.bad", outputSchema: { type: "string" } });
  a.registerTool({
    ...tool,
    id: "demo.fail",
    handler() {
      throw Error("secret");
    },
  });

  await a.start();
  const input = { text: "hello" };
  assert.deepEqual(
    (await a.executeTool(tool.id, input, options)).output,
    input,
  );

  await assert.rejects(a.executeTool(tool.id, {}, options), {
    code: "INVALID_INPUT",
  });

  await assert.rejects(
    a.executeTool(tool.id, input, { principal: { id: "u", permissions: [] } }),
    { code: "PERMISSION_DENIED" },
  );

  await assert.rejects(a.executeTool("demo.bad", input, options), {
    code: "INVALID_OUTPUT",
  });

  await assert.rejects(a.executeTool("demo.fail", input, options), {
    code: "EXECUTION_FAILED",
  });

  assert.doesNotMatch(JSON.stringify(a.history(principal)), /hello|secret/);
  await a.stop();
});

test("approval binding, expiry, rejection, reauthorization and single consumption", async () => {
  let time = 0,
    count = 0;
  const a = createShellKit({
    clock: { now: () => time, every: () => () => {} },
  });

  a.registerTool({
    ...tool,
    sideEffect: "internal-write",
    handler: () => ++count,
  });

  await a.start();
  /** Run the write tool, with an optional approval ID. */
  const run = (approvalId, text = "one", p = principal) =>
    a.executeTool(tool.id, { text }, { principal: p, approvalId });
  const { approvalId: id, status } = await run();
  assert.equal(status, "awaiting_approval");
  assert.throws(() =>
    a.resolveApproval(id, "approve", { id: "guest", permissions: [] }),
  );

  a.resolveApproval(id, "approve", principal);
  await assert.rejects(run(id, "two"), { code: "APPROVAL_MISMATCH" });
  await assert.rejects(run(id, "one", { ...principal, permissions: [] }), {
    code: "PERMISSION_DENIED",
  });

  await Promise.allSettled([run(id), run(id)]);
  await assert.rejects(run(id), { code: "APPROVAL_INVALID" });
  const rejected = (await run()).approvalId;
  a.resolveApproval(rejected, "reject", principal);
  await assert.rejects(run(rejected), { code: "APPROVAL_INVALID" });
  const expired = (await run()).approvalId;
  time = 400000;
  assert.throws(() => a.resolveApproval(expired, "approve", principal), {
    code: "APPROVAL_EXPIRED",
  });

  assert.equal(count, 1);
  await a.stop();
});

import {
  manualClock,
  memoryStorage,
  mockMessaging,
  mockAutomation,
} from "@shellkit/testing";

test("events isolate failures, suppress duplicates and bound recursion", async () => {
  const a = createShellKit({ storage: memoryStorage() });
  const event = { type: "demo.event", id: "first", data: { text: "go" } };
  const publisher = {
    principal: {
      ...principal,
      permissions: [
        ...principal.permissions,
        "events.publish",
        "events.demo.event",
      ],
    },
  };

  a.registerModule({
    ...module,
    events: [{ type: event.type, schema: tool.inputSchema }],
    eventHandlers: [
      {
        id: "fail",
        type: event.type,
        handler() {
          throw Error("private");
        },
      },
      {
        id: "ok",
        type: event.type,
        handler: (e, ctx) => ctx.executeTool(tool.id, e.data),
      },
      {
        id: "recursive",
        type: event.type,
        handler: (e, ctx) => ctx.dispatch({ type: e.type, data: e.data }),
      },
    ],
  });

  await a.start();
  await assert.rejects(a.dispatch(event, options), {
    code: "PERMISSION_DENIED",
  });

  await assert.rejects(a.dispatch({ ...event, data: {} }, publisher), {
    code: "INVALID_INPUT",
  });

  const result = await a.dispatch(event, publisher);
  assert.equal(result.status, "failed");
  assert.equal(result.outcomes[1].status, "succeeded");
  assert.equal((await a.dispatch(event, publisher)).status, "duplicate");
  assert.ok(a.history(principal).some((e) => e.error === "EVENT_DEPTH"));
  assert.equal(
    a
      .history(principal)
      .filter(
        (e) => e.kind === "tool" && e.correlationId === result.correlationId,
      ).length,
    8,
  );

  await a.stop();
});

test("invalid schedules, non-overlap, drain and timer disposal", async () => {
  const clock = manualClock(),
    a = createShellKit({ clock });
  let count = 0;
  const barrier = Promise.withResolvers();
  const task = {
    id: "job",
    intervalMs: 10,
    principal: { id: "timer", permissions: ["schedules.run"] },
    handler: async () => {
      count++;
      await barrier.promise;
    },
  };

  assert.throws(() =>
    a.registerModule({ ...module, schedules: [{ ...task, intervalMs: 0 }] }),
  );

  a.registerModule({ ...module, schedules: [task] });
  await a.start();
  const first = clock.advance(10);
  await clock.advance(10);
  const stopping = a.stop();
  barrier.resolve();
  await first;
  await stopping;
  await clock.advance(10);
  assert.equal(count, 1);
  assert.equal(a.history(principal)[0].kind, "schedule");
});

test("mock messaging, workflow and storage isolation", async () => {
  const mock = mockMessaging();
  await mock.service.send("demo", "hello");
  assert.equal(mock.outbox.length, 1);
  assert.equal((await mockAutomation().service.run("sync", {})).mock, true);
  const a = memoryStorage();
  a.set("one", 1);
  assert.equal(memoryStorage().get("one"), undefined);
});

test("late callbacks lose task privileges and policy denies an otherwise permitted action", async () => {
  let retained;
  const a = createShellKit({
    policy: ({ input }) => input.text !== "restricted",
  });

  a.registerModule({
    ...module,
    events: [{ type: "test", schema: fields({}) }],
    eventHandlers: [
      {
        type: "test",
        id: "listener",
        handler: (_event, context) => {
          retained = context;
        },
      },
    ],
  });

  await a.start();
  await assert.rejects(
    a.executeTool(tool.id, { text: "restricted" }, options),
    { code: "PERMISSION_DENIED" },
  );

  await a.dispatch(
    { type: "test", data: {} },
    {
      principal: {
        ...principal,
        permissions: [
          ...principal.permissions,
          "events.publish",
          "events.test",
        ],
      },
    },
  );

  assert.throws(() => retained.executeTool(tool.id, { text: "ok" }), {
    code: "NOT_RUNNING",
  });

  await a.stop();
});

test("adapters close on setup failure and invalid references fail before setup", async () => {
  const a = createShellKit();
  let closed = false;
  a.registerAdapter({
    id: "api",
    capability: "records.read",
    service: {},
    dispose: () => {
      closed = true;
    },
  });

  a.registerChannel({
    id: "channel",
    identify: () => principal,
    setup() {
      throw Error("bad channel");
    },
  });

  await assert.rejects(a.start(), /bad channel/);
  assert.equal(closed, true);
  const b = createShellKit();
  b.registerModule({
    ...module,
    eventHandlers: [{ id: "handler", type: "never", handler() {} }],
  });

  assert.throws(b.validate, { code: "EVENT_NOT_FOUND" });
});
