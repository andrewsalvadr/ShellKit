// Exercise real lifecycle transitions with explicit gates instead of timing assumptions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import { fields } from "@shellkit/contracts";

const manifest = { id: "feature", name: "Feature", version: "0.1.0" };

const principal = {
  id: "worker",
  permissions: ["tools.execute", "feature.read", "schedules.run"],
};

test("concurrent stop drains admitted work once and rejects new work", async () => {
  const shell = createShellKit();
  const gate = Promise.withResolvers(),
    entered = Promise.withResolvers();
  const calls = [];
  shell.registerModule({
    ...manifest,
    tools: [
      {
        id: "feature.read",
        name: "Read",
        description: "Wait for release",
        sideEffect: "read-only",
        inputSchema: fields({}),
        requiredPermissions: ["feature.read"],
        async handler() {
          entered.resolve();
          await gate.promise;
          calls.push("finished");
          return 1;
        },
      },
    ],
    dispose: () => calls.push("disposed"),
  });

  await shell.start();
  const active = shell.executeTool("feature.read", {}, { principal });
  await entered.promise;
  const stopping = Promise.allSettled([shell.stop(), shell.stop()]);
  assert.equal(shell.health().state, "stopping");
  await assert.rejects(shell.executeTool("feature.read", {}, { principal }), {
    code: "NOT_RUNNING",
  });

  assert.deepEqual(calls, []);
  gate.resolve();
  assert.equal((await active).output, 1);
  assert.deepEqual(
    (await stopping).map((r) => r.status),
    ["fulfilled", "fulfilled"],
  );

  await shell.stop();
  assert.deepEqual(calls, ["finished", "disposed"]);
});

for (const phase of ["module", "channel"]) {
  test(
    "stop during " +
      phase +
      " setup waits for that hook and skips remaining setup",
    async () => {
      const shell = createShellKit();
      const entered = Promise.withResolvers(),
        release = Promise.withResolvers(),
        calls = [];

      /** Wait until the test allows the step to finish. */
      const block = async () => {
        entered.resolve();
        await release.promise;
        calls.push("settled");
      };

      shell.registerModule({
        ...manifest,
        setup: phase === "module" ? block : undefined,
        dispose: () => calls.push("module"),
      });

      shell.registerChannel({
        id: "first",
        identify: () => principal,
        setup: block,
        dispose: () => calls.push("channel"),
      });

      shell.registerChannel({
        id: "later",
        identify: () => principal,
        setup: () => calls.push("unexpected"),
      });

      const boot = shell.start();
      await entered.promise;
      const results = Promise.allSettled([boot, shell.stop(), shell.stop()]);
      const state = shell.health().state;
      release.resolve();
      const [startup, first, second] = await results;
      assert.equal(state, "stopping");
      assert.equal(startup.reason?.code, "STARTUP_CANCELLED");
      assert.equal(first.status, "fulfilled");
      assert.equal(second.status, "fulfilled");
      assert.equal(shell.health().state, "stopped");
      assert.deepEqual(
        calls,
        phase === "module"
          ? ["settled", "module"]
          : ["settled", "channel", "module"],
      );
    },
  );
}

test("rollback preserves the startup error and all cleanup failures in reverse order", async () => {
  const shell = createShellKit();
  const original = Error("channel setup"),
    releaseChannel = Error("channel dispose"),
    releaseModule = Error("module dispose");

  const calls = [];
  shell.registerAdapter({
    id: "service",
    capability: "feature.service",
    service: {},
    dispose: () => calls.push("adapter"),
  });

  shell.registerModule({
    ...manifest,
    dispose() {
      calls.push("module");
      throw releaseModule;
    },
  });

  shell.registerChannel({
    id: "inbox",
    identify: () => principal,
    setup() {
      throw original;
    },

    async dispose() {
      calls.push("channel");
      throw releaseChannel;
    },
  });

  await assert.rejects(shell.start(), (error) => {
    assert.equal(error.cause, original);
    assert.deepEqual(error.errors, [original, releaseChannel, releaseModule]);
    return true;
  });

  assert.equal(shell.health().state, "stopped");
  await shell.stop();
  assert.deepEqual(calls, ["channel", "module", "adapter"]);
});

test("a failed timer registration cancels previously acquired timers before disposal", async () => {
  const calls = [];
  const clock = {
    now: () => 0,
    every(ms) {
      if (ms === 30) throw Error("clock failed");
      return () => calls.push(ms);
    },
  };

  const shell = createShellKit({ clock });
  shell.registerModule({
    ...manifest,
    schedules: [10, 20, 30].map((intervalMs) => ({
      id: "task" + intervalMs,
      intervalMs,
      principal,
      handler() {},
    })),
    dispose: () => calls.push("module"),
  });

  await assert.rejects(shell.start(), /clock failed/);
  assert.deepEqual(calls, [20, 10, "module"]);
  assert.equal(shell.health().state, "stopped");
});

test("shutdown waits for identity lookup before closing the channel", async () => {
  const shell = createShellKit();
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  let receive;
  const calls = [];
  shell.registerChannel({
    id: "external",
    setup(callback) {
      receive = callback;
    },

    async identify() {
      entered.resolve();
      await release.promise;
      calls.push("identified");
      return principal;
    },

    dispose: () => calls.push("closed"),
  });

  await shell.start();
  const message = receive({
    agentId: "demo",
    externalId: "sender",
    message: "hello",
  });

  await entered.promise;
  const stopping = shell.stop();
  await Promise.resolve();
  release.resolve();
  await assert.rejects(message, { code: "NOT_RUNNING" });
  await stopping;
  assert.deepEqual(calls, ["identified", "closed"]);
});

test("a validation failure can be corrected before explicit initialization", async () => {
  const shell = createShellKit();
  const calls = [];
  shell.registerModule({
    ...manifest,
    requires: [{ capability: "feature.service" }],
    setup: () => calls.push("setup"),
    dispose: () => calls.push("disposed"),
  });

  await assert.rejects(shell.start(), { code: "MISSING_CAPABILITY" });
  assert.equal(shell.health().state, "created");
  shell.registerAdapter({
    id: "service",
    capability: "feature.service",
    service: {},
  });

  await shell.initialize();
  assert.equal(shell.health().state, "initialized");
  await shell.start();
  await shell.stop();
  assert.deepEqual(calls, ["setup", "disposed"]);
  await assert.rejects(shell.start(), { code: "INVALID_STATE" });
});

test("overlapping shutdown calls report the same cleanup failure and never dispose twice", async () => {
  const shell = createShellKit();
  const failure = Error("close failed");
  let attempts = 0;
  shell.registerAdapter({
    id: "service",
    capability: "resource",
    service: {},
    dispose() {
      attempts++;
      throw failure;
    },
  });

  const [first, second] = await Promise.allSettled([
    shell.stop(),
    shell.stop(),
  ]);

  assert.equal(first.status, "rejected");
  assert.equal(second.status, "rejected");
  assert.equal(first.reason, second.reason);
  assert.deepEqual(first.reason.errors, [failure]);
  assert.equal(shell.health().state, "stopped");
  await shell.stop();
  assert.equal(attempts, 1);
});

test("invalid clock cancellation handles fail at startup and trigger rollback", async () => {
  const shell = createShellKit({
    clock: { now: () => 0, every: () => undefined },
  });

  let disposed = false;
  shell.registerModule({
    ...manifest,
    schedules: [{ id: "clock", intervalMs: 10, principal, handler() {} }],
    dispose() {
      disposed = true;
    },
  });

  await assert.rejects(
    shell.start(),
    /clock.every must return a cancellation function/,
  );

  assert.equal(disposed, true);
  assert.equal(shell.health().state, "stopped");
});

test("two start attempts cannot initialize a module twice", async () => {
  const shell = createShellKit();
  let count = 0;
  shell.registerModule({
    ...manifest,
    setup() {
      count++;
    },
  });

  const [first, second] = await Promise.allSettled([
    shell.start(),
    shell.start(),
  ]);

  assert.equal(first.status, "fulfilled");
  assert.equal(second.reason.code, "INVALID_STATE");
  assert.equal(count, 1);
  await shell.stop();
});
