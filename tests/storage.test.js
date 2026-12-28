// Replace storage with failing, foreign and durable adapters. Finished work must keep its real outcome.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createShellKit } from "@shellkit/core";
import { createApi } from "@shellkit/api";
import { fields } from "@shellkit/contracts";
import { manualClock, mockAI } from "@shellkit/testing";

const principal = {
  id: "worker",
  permissions: [
    "tools.execute",
    "demo.use",
    "agents.invoke",
    "agents.guide",
    "events.publish",
    "events.demo.event",
    "executions.read",
    "approvals.resolve",
  ],
};

const options = { principal };

const tool = {
  id: "demo.run",
  name: "Run",
  description: "Return a fixture value",
  inputSchema: fields({}),
  requiredPermissions: ["demo.use"],
  sideEffect: "read-only",
  handler: () => "done",
};

/**
 * Store JSON text like a database would, with null for missing rows.
 * @param {Map<string,string>} [rows] - Rows shared by successive runtimes.
 */
function jsonStorage(rows = new Map()) {
  return {
    get: (key) => JSON.parse(rows.get(key) ?? "null"),
    set(key, value) {
      rows.set(key, JSON.stringify(value));
    },

    delete(key) {
      rows.delete(key);
    },
  };
}

/**
 * Start one runtime with a tool, a remembering agent and an event.
 * @param {import("node:test").TestContext} t - Cleanup owner.
 * @param {object} settings - Storage and other runtime settings.
 * @param {object} [changes] - Tool overrides.
 */
async function host(t, settings, changes = {}) {
  const shell = createShellKit(settings);
  shell.registerModule({
    id: "demo",
    name: "Demo",
    version: "0.1.0",
    tools: [{ ...tool, ...changes }],
    events: [{ type: "demo.event", schema: fields({}) }],
  });

  shell.registerAdapter(
    mockAI(({ messages }) => ({
      type: "final",
      text: messages.map((item) => item.text).join("|"),
    })),
  );

  shell.registerAgent({
    id: "guide",
    name: "Guide",
    instructions: "Repeat the conversation.",
    aiProvider: "mock-ai",
    allowedTools: [],
    permissions: [],
  });

  await shell.start();
  t.after(() => shell.stop());
  return shell;
}

test("losing a history record never changes the outcome of finished work", async (t) => {
  const failure = Error("private path is full");
  const lost = [];
  const storage = {
    ...jsonStorage(),
    set(key) {
      if (key === "history") throw failure;
    },
  };

  const shell = await host(
    t,
    { storage, onHistoryError: (error) => lost.push(error) },
    {
      inputSchema: fields({ fail: { type: "boolean" } }),
      handler({ fail }) {
        if (fail) throw Error("handler");
        return "done";
      },
    },
  );

  /** Run the tool and choose whether it fails. */
  const run = (fail) => shell.executeTool(tool.id, { fail }, options);
  assert.equal((await run(false)).output, "done");
  await assert.rejects(run(true), { code: "EXECUTION_FAILED" });
  assert.deepEqual(
    lost.map((error) => [error.code, error.cause]),
    [
      ["STORAGE_ERROR", failure],
      ["STORAGE_ERROR", failure],
    ],
  );
});

test("without a working callback, lost history warns once and hides the storage error", async (t) => {
  for (const onHistoryError of [
    undefined,
    () => {
      throw Error("reporter failed");
    },
  ]) {
    const warnings = [];
    /** Collect process warnings. */
    const listen = (warning) => warnings.push(warning);
    process.on("warning", listen);
    t.after(() => process.off("warning", listen));
    const shell = await host(t, {
      onHistoryError,
      storage: {
        ...jsonStorage(),
        set() {
          throw Error("private path");
        },
      },
    });

    const warned = once(process, "warning");
    await shell.executeTool(tool.id, {}, options);
    await shell.executeTool(tool.id, {}, options);
    await warned;
    process.off("warning", listen);
    const relevant = warnings.filter(({ code }) => code === "SHELLKIT_HISTORY");
    assert.equal(relevant.length, 1);
    assert.doesNotMatch(String(relevant[0].stack), /private path/);
  }
});

test("asynchronous, unreachable or corrupted storage fails before module setup", async () => {
  for (const [get, code, message] of [
    [
      async () => undefined,
      "INVALID_CONFIGURATION",
      "storage.get must be synchronous",
    ],
    [
      () => Promise.reject(Error("offline")),
      "INVALID_CONFIGURATION",
      "storage.get must be synchronous",
    ],
    [
      () => {
        throw Error("offline");
      },
      "STORAGE_ERROR",
      "storage.get failed",
    ],
    [() => ({}), "STORAGE_ERROR", "Stored history is not a list"],
  ]) {
    let setup = false;
    const shell = createShellKit({ storage: { ...jsonStorage(), get } });
    shell.registerModule({
      id: "demo",
      name: "Demo",
      version: "0.1.0",
      setup() {
        setup = true;
      },
    });

    await assert.rejects(shell.start(), { code, message });
    assert.equal(setup, false);
    assert.equal(shell.health().state, "created");
    await shell.stop();
  }
});

test("a claim that cannot be stored stops the work before it starts", async (t) => {
  let calls = 0;
  let result = () => {
    throw Error("private host is offline");
  };

  const storage = {
    ...jsonStorage(),
    set: (key) => (key === "history" ? undefined : result()),
  };

  const shell = await host(t, { storage }, { handler: () => ++calls });
  const api = await createApi(shell, { authenticate: () => principal });
  t.after(() => api.close());
  const response = await api.inject({
    method: "POST",
    url: "/api/v1/tools/demo.run/execute",
    payload: { input: {}, idempotencyKey: "one" },
  });

  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.json().error, { code: "STORAGE_ERROR" });
  await assert.rejects(
    shell.dispatch({ type: "demo.event", data: {} }, options),
    { code: "STORAGE_ERROR" },
  );

  // A write that returns a promise is unfinished, so it cannot count as a claim.
  result = async () => {};
  await assert.rejects(
    shell.executeTool(tool.id, {}, { ...options, idempotencyKey: "two" }),
    { message: "storage.set must be synchronous" },
  );

  assert.equal(calls, 0);
});

test("durable records survive a restart while pending reviews do not", async (t) => {
  const rows = new Map();
  const keyed = { ...options, idempotencyKey: "order-1" };
  const chat = { ...options, conversationId: "thread" };
  const event = { id: "event-1", type: "demo.event", data: {} };
  const first = await host(t, { storage: jsonStorage(rows) });
  await first.executeTool(tool.id, {}, keyed);
  await first.dispatch(event, options);
  await first.invokeAgent("guide", "hello", chat);
  await first.stop();

  const second = await host(
    t,
    { storage: jsonStorage(rows) },
    { approval: true },
  );

  assert.deepEqual(second.history(principal), first.history(principal));
  await assert.rejects(second.executeTool(tool.id, {}, keyed), {
    code: "DUPLICATE_ACTION",
  });

  assert.equal((await second.dispatch(event, options)).status, "duplicate");
  assert.equal(
    (await second.invokeAgent("guide", "again", chat)).text,
    "hello|hello|again",
  );

  const { approvalId } = await second.executeTool(tool.id, {}, options);
  second.resolveApproval(approvalId, "approve", principal);
  await second.stop();

  const third = await host(
    t,
    { storage: jsonStorage(rows) },
    { approval: true },
  );

  assert.deepEqual(third.listApprovals(principal), []);
  await assert.rejects(
    third.executeTool(tool.id, {}, { ...options, approvalId }),
    { code: "APPROVAL_MISMATCH" },
  );
});

test("finished reviews are bounded without reopening a rejected or expired key", async (t) => {
  const clock = manualClock();
  const shell = await host(
    t,
    { clock, configuration: { retention: 2, approvalMs: 10 } },
    { approval: true },
  );

  /** Run the tool with extra options. */
  const run = (extra) =>
    shell.executeTool(tool.id, {}, { ...options, ...extra });
  /** Approve or reject a request. */
  const resolve = ({ approvalId }, decision) =>
    shell.resolveApproval(approvalId, decision, principal);
  const consumed = { idempotencyKey: "consumed" };
  const review = await run(consumed);
  resolve(review, "approve");
  await run({ ...consumed, approvalId: review.approvalId });
  const rejected = { idempotencyKey: "rejected" };
  resolve(await run(rejected), "reject");
  const expired = { idempotencyKey: "expired" };
  await run(expired);
  for (let i = 0; i < 10; i++) {
    await clock.advance(10);
    await run();
  }

  const pending = await run();
  const statuses = shell.listApprovals(principal).map((item) => item.status);
  assert.deepEqual(statuses, [
    "rejected",
    "expired",
    "expired",
    "expired",
    "pending",
    "pending",
  ]);

  assert.equal(shell.listApprovals(principal).at(-1).id, pending.approvalId);
  await assert.rejects(run(consumed), { code: "DUPLICATE_ACTION" });
  await assert.rejects(run(rejected), { code: "APPROVAL_INVALID" });
  await assert.rejects(run(expired), { code: "APPROVAL_EXPIRED" });
});
