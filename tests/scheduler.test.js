// Control every tick and deadline. No test waits for a real interval.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import { fields } from "@shellkit/contracts";
import { manualClock } from "@shellkit/testing";

const principal = {
  id: "timer",
  permissions: ["schedules.run", "tools.execute", "demo.use"],
};

const auditor = { id: "auditor", permissions: ["executions.read"] };

/**
 * Start a host with one ten millisecond task and an operation it may call.
 * @param {import("node:test").TestContext} t - Cleanup owner.
 * @param {object} task - Handler and optional deadline.
 */
async function scheduled(t, task) {
  const clock = manualClock();
  const shell = createShellKit({ clock });
  let disposed = false;
  shell.registerModule({
    id: "jobs",
    name: "Jobs",
    version: "0.1.0",
    tools: [
      {
        id: "demo.run",
        name: "Run",
        description: "Return a fixture value",
        inputSchema: fields({}),
        requiredPermissions: ["demo.use"],
        sideEffect: "read-only",
        handler: () => "done",
      },
    ],
    schedules: [{ id: "job", intervalMs: 10, principal, ...task }],
    dispose() {
      disposed = true;
    },
  });

  await shell.start();
  t.after(() => shell.stop());
  /** List the recorded results, newest first. */
  const statuses = () => shell.history(auditor).map((entry) => entry.status);
  return { clock, shell, statuses, isDisposed: () => disposed };
}

test("a schedule rejects invalid deadlines", () => {
  for (const timeoutMs of [0, -1, 1.5, "10", 2147483648])
    assert.throws(
      () =>
        createShellKit().registerModule({
          id: "jobs",
          name: "Jobs",
          version: "0.1.0",
          schedules: [
            { id: "job", intervalMs: 10, principal, timeoutMs, handler() {} },
          ],
        }),
      { code: "INVALID_CONFIGURATION" },
    );
});

test("a deadline ends the run but never lets two handlers overlap", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  let context,
    calls = 0,
    late;

  const { clock, statuses } = await scheduled(t, {
    timeoutMs: 5,
    async handler(ctx) {
      calls++;
      if (calls > 1) return;
      context = ctx;
      entered.resolve();
      await release.promise;
      try {
        await ctx.executeTool("demo.run", {});
      } catch (error) {
        late = error.code;
      }
    },
  });

  const first = clock.advance(10);
  await entered.promise;
  t.mock.timers.tick(5);
  await first;
  assert.deepEqual(statuses(), ["timed_out"]);
  assert.equal(context.signal.aborted, true);
  // The first handler ignored its signal and is still running.
  await clock.advance(10);
  assert.equal(calls, 1);
  release.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(late, "NOT_RUNNING");
  await clock.advance(10);
  assert.equal(calls, 2);
  assert.deepEqual(statuses(), ["succeeded", "timed_out"]);
});

test("a deadline lets shutdown finish when a handler never settles", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const entered = Promise.withResolvers();
  const { clock, shell, statuses, isDisposed } = await scheduled(t, {
    timeoutMs: 5,
    handler() {
      entered.resolve();
      return new Promise(() => {});
    },
  });

  const run = clock.advance(10);
  await entered.promise;
  const stopping = shell.stop();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(isDisposed(), false);
  t.mock.timers.tick(5);
  await stopping;
  await run;
  assert.equal(isDisposed(), true);
  assert.deepEqual(statuses(), ["timed_out"]);
});

test("failures and denied identities are recorded without stopping later ticks", async (t) => {
  let fail = true;
  const { clock, statuses } = await scheduled(t, {
    handler(ctx) {
      if (fail) throw Error("private");
      return ctx.executeTool("demo.run", {});
    },
  });

  await clock.advance(10);
  fail = false;
  await clock.advance(10);
  assert.deepEqual(statuses(), ["succeeded", "succeeded", "failed"]);
  const denied = await scheduled(t, {
    principal: { id: "timer", permissions: [] },
    handler() {},
  });

  await denied.clock.advance(10);
  await denied.clock.advance(10);
  assert.deepEqual(denied.statuses(), ["denied", "denied"]);
});

test("a broken clock fails at startup and a corrected clock cannot record negative time", async (t) => {
  for (const time of [undefined, NaN, Infinity, "now"]) {
    const shell = createShellKit({
      clock: { now: () => time, every: () => () => {} },
    });

    await assert.rejects(shell.start(), {
      code: "INVALID_CONFIGURATION",
      message: "clock.now must return milliseconds",
    });
  }

  let time = 1000;
  const shell = createShellKit({
    clock: { now: () => (time -= 10), every: () => () => {} },
  });

  shell.registerModule({
    id: "demo",
    name: "Demo",
    version: "0.1.0",
    events: [{ type: "demo.event", schema: fields({}) }],
  });

  await shell.start();
  t.after(() => shell.stop());
  const publisher = {
    id: "publisher",
    permissions: ["events.publish", "events.demo.event"],
  };

  await shell.dispatch(
    { type: "demo.event", data: {} },
    { principal: publisher },
  );

  assert.equal(shell.history(auditor)[0].durationMs, 0);
});
