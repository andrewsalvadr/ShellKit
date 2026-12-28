// Follow event and scheduled work across the public dispatcher, tools and history.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createShellKit } from "@shellkit/core";
import { fields, ShellKitError } from "@shellkit/contracts";
import { manualClock } from "@shellkit/testing";

const principal = {
  id: "worker",
  permissions: [
    "events.publish",
    "events.demo.start",
    "events.demo.child",
    "tools.execute",
    "demo.read",
    "executions.read",
    "approvals.resolve",
    "schedules.run",
  ],
};

const event = { id: "request-1", type: "demo.start", data: {} };

const tool = {
  id: "demo.read",
  name: "Read",
  description: "Test task outcomes",
  inputSchema: fields({}),
  requiredPermissions: ["demo.read"],
  sideEffect: "read-only",
  handler: () => ({ ok: true }),
};

const manifest = {
  id: "demo",
  name: "Demo",
  version: "0.1.0",
  events: [
    { type: event.type, schema: fields({}) },
    { type: "demo.child", schema: fields({}) },
  ],
  tools: [tool],
};

/**
 * Create one isolated host per scenario and dispose it even on assertion failures.
 * @param {import('node:test').TestContext} t - Current test.
 * @param {object} changes - Scenario-specific declarations.
 * @param {object} [settings] - Runtime settings such as a manual clock.
 */
async function start(t, changes, settings = {}) {
  const shell = createShellKit(settings);
  shell.registerModule({ ...manifest, ...changes });
  await shell.start();
  t.after(() => shell.stop());
  return shell;
}

test("denied handlers retain their status and execution IDs while siblings continue", async (t) => {
  const shell = await start(
    t,
    {
      eventHandlers: [
        {
          id: "restricted",
          type: event.type,
          handler: (_event, ctx) => ctx.executeTool(tool.id, {}),
        },
        {
          id: "independent",
          type: event.type,
          handler: () => ({ status: "succeeded" }),
        },
      ],
    },
    { policy: () => false },
  );

  const result = await shell.dispatch(event, { principal });
  assert.equal(result.status, "denied");
  assert.deepEqual(
    result.outcomes.map((item) => item.status),
    ["denied", "succeeded"],
  );

  const [denied] = result.outcomes;
  assert.equal(denied.error, "PERMISSION_DENIED");
  const history = shell.history(principal);
  const handler = history.find(
    (entry) => entry.executionId === denied.executionId,
  );

  assert.equal(handler.status, "denied");
  assert.equal(handler.parentExecutionId, result.executionId);
  assert.equal(
    history.find((entry) => entry.kind === "tool").parentExecutionId,
    handler.executionId,
  );

  assert.ok(history.every((entry) => entry.eventId === event.id));
});

test("nested dispatch preserves causation and reports a timeout to its parent", async (t) => {
  const shell = await start(t, {
    eventHandlers: [
      {
        id: "forward",
        type: event.type,
        handler: (_event, ctx) =>
          ctx.dispatch({ type: "demo.child", id: "request-2", data: {} }),
      },
      {
        id: "slow",
        type: "demo.child",
        handler() {
          throw new ShellKitError("EXECUTION_TIMEOUT", "sensitive diagnosis");
        },
      },
    ],
  });

  const result = await shell.dispatch(event, { principal });
  assert.equal(result.status, "timed_out");
  const history = shell.history(principal);
  assert.equal(history.length, 4);
  assert.ok(
    history.every(
      (entry) =>
        entry.status === "timed_out" &&
        entry.correlationId === result.correlationId,
    ),
  );

  const child = history.find((entry) => entry.id === "demo.child");
  assert.equal(child.eventId, "request-2");
  assert.equal(child.causationId, event.id);
  assert.equal(child.parentExecutionId, result.outcomes[0].executionId);
  assert.doesNotMatch(JSON.stringify([result, history]), /sensitive diagnosis/);
});

test("caller cancellation skips remaining handlers and preserves the duplicate claim", async (t) => {
  const controller = new AbortController();
  let laterCalls = 0;
  const shell = await start(t, {
    eventHandlers: [
      {
        id: "abort",
        type: event.type,
        handler() {
          controller.abort("private reason");
          controller.signal.throwIfAborted();
        },
      },
      {
        id: "later",
        type: event.type,
        handler() {
          laterCalls++;
        },
      },
    ],
  });

  await assert.rejects(
    shell.dispatch(event, { principal, signal: controller.signal }),
    { code: "EXECUTION_CANCELLED" },
  );

  assert.equal(laterCalls, 0);
  assert.deepEqual(
    shell.history(principal).map((entry) => entry.status),
    ["cancelled", "cancelled"],
  );

  assert.equal(
    (await shell.dispatch(event, { principal })).status,
    "duplicate",
  );
});

test("returned handler outcomes cannot silently become a successful event", async (t) => {
  const shell = await start(t, {
    eventHandlers: [
      { id: "relay", type: event.type, handler: (e) => ({ status: e.id }) },
    ],
  });

  for (const status of [
    "cancelled",
    "denied",
    "timed_out",
    "duplicate",
    "failed",
    "succeeded",
  ]) {
    const result = await shell.dispatch(
      { ...event, id: status },
      { principal },
    );

    assert.equal(result.status, status);
    assert.equal(shell.history(principal)[0].status, status);
  }
});

test("scheduled approvals link the job and the tool to the same review request", async (t) => {
  const clock = manualClock();
  const shell = await start(
    t,
    {
      tools: [{ ...tool, approval: true }],
      schedules: [
        {
          id: "reminder",
          intervalMs: 10,
          principal,
          handler: (ctx) => ctx.executeTool(tool.id, {}),
        },
      ],
    },
    { clock },
  );

  await clock.advance(10);
  const [job, operation] = shell.history(principal);
  const [review] = shell.listApprovals(principal);
  assert.equal(job.status, "awaiting_approval");
  assert.equal(job.approvalId, review.id);
  assert.equal(operation.approvalId, review.id);
  assert.equal(operation.parentExecutionId, job.executionId);
  assert.equal(operation.executionId, review.executionId);
});

test("a sibling failure keeps a pending review visible and suppresses raw errors", async (t) => {
  const shell = await start(t, {
    tools: [{ ...tool, approval: true }],
    eventHandlers: [
      {
        id: "request",
        type: event.type,
        handler: (_event, ctx) => ctx.executeTool(tool.id, {}),
      },
      {
        id: "failure",
        type: event.type,
        handler() {
          throw Error("private diagnosis");
        },
      },
    ],
  });

  const result = await shell.dispatch(event, { principal });
  const [pending, failed] = result.outcomes;
  assert.equal(result.status, "failed");
  assert.equal(pending.status, "awaiting_approval");
  assert.equal(pending.approvalId, shell.listApprovals(principal)[0].id);
  assert.equal(failed.error, "EXECUTION_FAILED");
  const history = shell.history(principal);
  assert.equal(
    history.find((entry) => entry.executionId === pending.executionId)
      .approvalId,
    pending.approvalId,
  );

  assert.doesNotMatch(JSON.stringify([result, history]), /private diagnosis/);
});

test("events forwarded with an undefined ID are separate deliveries", async (t) => {
  let deliveries = 0;
  const shell = await start(t, {
    eventHandlers: [
      {
        id: "count",
        type: event.type,
        handler() {
          deliveries++;
        },
      },
    ],
  });

  /** Send the same event again. */
  const forward = () =>
    shell.dispatch(
      { ...event, id: undefined, source: undefined, version: undefined },
      { principal },
    );

  const [first, second] = [await forward(), await forward()];
  assert.equal(first.status, "succeeded");
  assert.equal(second.status, "succeeded");
  assert.ok(first.eventId);
  assert.notEqual(first.eventId, second.eventId);
  assert.equal(deliveries, 2);
});
