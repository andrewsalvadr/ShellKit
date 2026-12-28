// Use synthetic actions to test duplicate protection before, during and after review.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createShellKit, ShellKitError } from "@shellkit/core";
import { fields } from "@shellkit/contracts";
import { manualClock } from "@shellkit/testing";
import { createApi } from "@shellkit/api";

const principal = {
  id: "worker",
  permissions: [
    "tools.execute",
    "demo.send",
    "events.publish",
    "events.order",
    "schedules.run",
  ],
};

const reviewer = {
  id: "reviewer",
  permissions: ["approvals.resolve", "executions.read"],
};

const tool = {
  id: "demo.send",
  name: "Send",
  description: "Mock delivery",
  inputSchema: fields({ order: { type: "integer" } }),
  sideEffect: "external-communication",
  requiredPermissions: ["demo.send"],
  idempotent: true,
  handler: () => ({ sent: true }),
};

const input = { order: 42 };
const key = "order-42";

/**
 * Start a fresh review queue for each test.
 * @param {import("node:test").TestContext} t - Test cleanup.
 * @param {object} changes - Tool overrides.
 * @param {object} settings - Host services or clock.
 */
async function fixture(t, changes = {}, settings = {}) {
  const shell = createShellKit(settings);
  shell.registerTool({ ...tool, ...changes });
  await shell.start();
  t.after(() => shell.stop());

  /** Run the write tool, with an optional approval ID. */
  const run = (approvalId, args = input, options = {}) =>
    shell.executeTool(tool.id, args, {
      principal,
      idempotencyKey: key,
      approvalId,
      ...options,
    });

  return { shell, run };
}

test("matching concurrent requests share a review without granting execution", async (t) => {
  const { shell, run } = await fixture(t);
  const [first, second] = await Promise.all([run(), run()]);
  assert.equal(first.status, "awaiting_approval");
  assert.equal(first.approvalId, second.approvalId);
  assert.notEqual(first.executionId, second.executionId);
  assert.equal(shell.listApprovals(reviewer).length, 1);
  await assert.rejects(run(undefined, { order: 43 }), {
    code: "APPROVAL_MISMATCH",
  });

  shell.resolveApproval(first.approvalId, "approve", reviewer);
  await assert.rejects(run(), { code: "APPROVAL_REQUIRED" });
  await assert.rejects(
    run(first.approvalId, input, { idempotencyKey: "other" }),
    { code: "APPROVAL_MISMATCH" },
  );

  assert.equal((await run(first.approvalId)).status, "succeeded");
  await assert.rejects(run(), { code: "DUPLICATE_ACTION" });
  assert.equal(shell.listApprovals(reviewer).length, 1);
});

test("rejected and expired keys cannot silently generate fresh requests", async (t) => {
  const clock = manualClock();
  const { shell, run } = await fixture(
    t,
    {},
    { clock, configuration: { approvalMs: 10 } },
  );

  const { approvalId } = await run();
  shell.resolveApproval(approvalId, "reject", reviewer);
  await assert.rejects(run(), { code: "APPROVAL_INVALID" });
  /** Run a different action with its own key. */
  const next = () => run(undefined, input, { idempotencyKey: "next" });
  const pending = await next();
  shell.resolveApproval(pending.approvalId, "approve", reviewer);
  await clock.advance(10);
  await assert.rejects(next(), { code: "APPROVAL_EXPIRED" });
  assert.deepEqual(
    shell.listApprovals(reviewer).map((item) => item.status),
    ["rejected", "expired"],
  );
});

test("an in-flight write with the same approval can only enter the handler once", async (t) => {
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  let count = 0;
  const { shell, run } = await fixture(t, {
    handler: async () => {
      count++;
      entered.resolve();
      await release.promise;
    },
  });

  const { approvalId } = await run();
  shell.resolveApproval(approvalId, "approve", reviewer);
  const first = run(approvalId);
  await entered.promise;
  try {
    await assert.rejects(run(approvalId), { code: "DUPLICATE_ACTION" });
  } finally {
    release.resolve();
    await first;
  }

  assert.equal(count, 1);
});

test("retries restore the approved arguments, identity and key and record attempts", async (t) => {
  const calls = [];
  const { shell, run } = await fixture(t, {
    retries: 1,
    handler(args, ctx) {
      calls.push([args.order, ctx.idempotencyKey, ctx.principal.id]);
      if (calls.length === 1) {
        args.order = 0;
        ctx.idempotencyKey = "changed";
        ctx.principal.id = "changed";
        throw new ShellKitError("PROVIDER_ERROR");
      }

      return { sent: true };
    },
  });

  const { approvalId } = await run();
  shell.resolveApproval(approvalId, "approve", reviewer);
  await run(approvalId);
  assert.deepEqual(calls, [
    [42, key, "worker"],
    [42, key, "worker"],
  ]);

  const [completed, pending] = shell.history(reviewer);
  assert.equal(completed.attempts, 2);
  assert.equal(completed.approvalId, approvalId);
  assert.equal(pending.attempts, 0);
  assert.doesNotMatch(JSON.stringify(shell.history(reviewer)), /order-42/);
});

test("exhausted retries retain the claim after a possible external effect", async (t) => {
  let calls = 0;
  const { shell, run } = await fixture(t, {
    retries: 2,
    handler() {
      calls++;
      throw new ShellKitError("PROVIDER_ERROR");
    },
  });

  const { approvalId } = await run();
  shell.resolveApproval(approvalId, "approve", reviewer);
  await assert.rejects(run(approvalId), { code: "PROVIDER_ERROR" });
  assert.equal(shell.history(reviewer)[0].attempts, 3);
  await assert.rejects(run(approvalId), { code: "DUPLICATE_ACTION" });
  assert.equal(calls, 3);
});

test("retry validation rejects unsafe writes and permanent errors do not retry", async (t) => {
  assert.throws(
    () =>
      createShellKit().registerTool({ ...tool, idempotent: false, retries: 1 }),
    { code: "INVALID_CONFIGURATION" },
  );

  let count = 0;
  const { shell, run } = await fixture(t, {
    retries: 3,
    handler() {
      count++;
      throw Error("permanent");
    },
  });

  await assert.rejects(run(undefined, input, { idempotencyKey: undefined }), {
    code: "INVALID_INPUT",
  });

  const { approvalId } = await run();
  shell.resolveApproval(approvalId, "approve", reviewer);
  await assert.rejects(run(approvalId), { code: "EXECUTION_FAILED" });
  assert.equal(count, 1);
});

test("a storage failure before the claim leaves the approval usable", async (t) => {
  const storage = new Map();
  let unavailable = true,
    calls = 0;
  const { shell, run } = await fixture(
    t,
    { handler: () => ++calls },
    {
      storage: {
        get: (id) => storage.get(id),
        delete: (id) => storage.delete(id),
        set(id, value) {
          if (unavailable && id !== "history") throw Error("offline");
          storage.set(id, value);
        },
      },
    },
  );

  const { approvalId } = await run();
  shell.resolveApproval(approvalId, "approve", reviewer);
  await assert.rejects(run(approvalId), { code: "STORAGE_ERROR" });
  assert.equal(calls, 0);
  assert.equal(shell.listApprovals(reviewer)[0].status, "approved");
  unavailable = false;
  await run(approvalId);
  assert.equal(calls, 1);
});

test("an event and a timer can propose the same keyed action without overriding identity", async (t) => {
  const clock = manualClock(),
    shell = createShellKit({ clock });

  /** Ask for the same write from inside a handler. */
  const request = (ctx) =>
    ctx.executeTool(tool.id, input, {
      idempotencyKey: key,
      principal: reviewer,
    });

  shell.registerModule({
    id: "jobs",
    name: "Jobs",
    version: "0.1.0",
    tools: [tool],
    events: [{ type: "order", schema: fields({}) }],
    eventHandlers: [
      { id: "send", type: "order", handler: (_event, ctx) => request(ctx) },
    ],
    schedules: [{ id: "refresh", intervalMs: 10, principal, handler: request }],
  });

  await shell.start();
  t.after(() => shell.stop());
  const event = await shell.dispatch(
    { type: "order", data: {} },
    { principal },
  );

  assert.equal(event.status, "awaiting_approval");
  await clock.advance(10);
  const approvals = shell.listApprovals(reviewer);
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].principalId, principal.id);
  assert.equal(
    shell.history(reviewer)[0].approvalId,
    event.outcomes[0].approvalId,
  );
});

test("HTTP retries return the pending ID and require an explicit approved resubmission", async (t) => {
  const { shell } = await fixture(t);
  const api = await createApi(shell, { authenticate: () => principal });
  t.after(() => api.close());

  /** Send the write over REST, with an optional approval ID. */
  const send = (approvalId) =>
    api.inject({
      method: "POST",
      url: "/api/v1/tools/demo.send/execute",
      payload: { input, idempotencyKey: key, approvalId },
    });

  const { approvalId } = (await send()).json().data;
  assert.equal((await send()).json().data.approvalId, approvalId);
  shell.resolveApproval(approvalId, "approve", reviewer);
  const missing = await send();
  assert.equal(missing.statusCode, 409);
  assert.equal(missing.json().error.code, "APPROVAL_REQUIRED");
  assert.equal((await send(approvalId)).json().data.status, "succeeded");
});

test("a revoked policy stops retries after the first transient failure", async (t) => {
  let allowed = true,
    calls = 0;
  const { shell, run } = await fixture(
    t,
    {
      retries: 2,
      handler() {
        calls++;
        allowed = false;
        throw new ShellKitError("PROVIDER_ERROR");
      },
    },
    { policy: async () => allowed },
  );

  const { approvalId } = await run();
  shell.resolveApproval(approvalId, "approve", reviewer);
  await assert.rejects(run(approvalId), { code: "PERMISSION_DENIED" });
  assert.equal(calls, 1);
  assert.equal(shell.history(reviewer)[0].attempts, 1);
  assert.equal(shell.listApprovals(reviewer)[0].status, "consumed");
});

test("a policy returning after the deadline cannot consume the approved action", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const entered = Promise.withResolvers(),
    late = Promise.withResolvers();
  let wait = false,
    calls = 0;
  const { shell, run } = await fixture(
    t,
    { timeoutMs: 20, handler: () => ++calls },
    {
      policy: () => {
        if (!wait) return true;
        entered.resolve();
        return late.promise;
      },
    },
  );

  const { approvalId } = await run();
  shell.resolveApproval(approvalId, "approve", reviewer);
  wait = true;
  const delayed = run(approvalId);
  await entered.promise;
  t.mock.timers.tick(20);
  await assert.rejects(delayed, { code: "EXECUTION_TIMEOUT" });
  late.resolve(true);
  await late.promise;
  assert.equal(calls, 0);
  assert.equal(shell.listApprovals(reviewer)[0].status, "approved");
  wait = false;
  await run(approvalId);
  assert.equal(calls, 1);
});

test("caller identity scopes duplicate keys and separates review records", async (t) => {
  const { shell, run } = await fixture(t);
  const other = { principal: { ...principal, id: "other" } };
  const first = await run(),
    second = await run(undefined, input, other);
  assert.notEqual(first.approvalId, second.approvalId);
  shell.resolveApproval(first.approvalId, "approve", reviewer);
  await assert.rejects(run(first.approvalId, input, other), {
    code: "APPROVAL_MISMATCH",
  });

  assert.equal((await run(first.approvalId)).status, "succeeded");
  assert.equal(
    (await run(undefined, input, other)).approvalId,
    second.approvalId,
  );
});
