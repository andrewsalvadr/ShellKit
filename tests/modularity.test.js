// Add, remove, switch off and replace blocks through public registration and configuration only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import { fields, label } from "@shellkit/contracts";
import {
  business,
  calculator,
  customer,
  greeter,
  knowledgeSearch,
  reporting,
} from "@shellkit/examples";
import { manualClock, mockAI, mockKnowledge } from "@shellkit/testing";

const principal = {
  id: "owner",
  permissions: [
    "tools.execute",
    "greeter.use",
    "calculator.execute",
    "agents.invoke",
    "agents.customer",
    "agents.business",
    "events.publish",
    "events.payment.received",
    "executions.read",
  ],
};

const options = { principal };

/**
 * Describe a small module without repeating its display fields.
 * @param {string} id - Module ID.
 * @param {object} [parts] - Other manifest fields.
 */
const block = (id, parts = {}) => ({
  id,
  name: id,
  version: "0.1.0",
  ...parts,
});

/**
 * Register blocks without starting them.
 * @param {object} blocks - Definitions grouped by registry.
 * @param {object} [settings] - Runtime settings.
 */
function assemble(
  { modules = [], tools = [], adapters = [], agents = [], channels = [] },
  settings = {},
) {
  const shell = createShellKit(settings);
  modules.forEach(shell.registerModule);
  tools.forEach(shell.registerTool);
  adapters.forEach(shell.registerAdapter);
  agents.forEach(shell.registerAgent);
  channels.forEach(shell.registerChannel);
  return shell;
}

const rows = { id: "rows", capability: "records.read", service: { list() {} } };

const assistants = {
  modules: [greeter, calculator],
  tools: [knowledgeSearch],
  adapters: [mockAI(), mockKnowledge([])],
  agents: [customer, business],
};

test("a scheduled application runs without agents, AI or channels", async (t) => {
  const clock = manualClock();
  const shell = assemble(
    {
      modules: [reporting],
      adapters: [{ ...rows, service: { list: () => [1, 2] } }],
    },
    { clock },
  );

  await shell.start();
  t.after(() => shell.stop());
  await clock.advance(3600000);
  assert.deepEqual(
    shell.history(principal).map(({ kind, status }) => [kind, status]),
    [
      ["schedule", "succeeded"],
      ["tool", "succeeded"],
    ],
  );

  assert.deepEqual(shell.inspect().agents, []);
});

test("agents and channels switch off independently of the blocks they use", async (t) => {
  const opened = [];

  /** Create a channel that records when it opens. */
  const channel = (id) => ({
    id,
    identify: () => principal,
    setup: () => opened.push(id),
  });

  const shell = assemble(
    { ...assistants, channels: [channel("inbox"), channel("website")] },
    {
      configuration: {
        modules: { calculator: { enabled: false } },
        agents: { business: { enabled: false }, customer: {} },
        channels: { inbox: { enabled: false } },
      },
    },
  );

  await shell.start();
  t.after(() => shell.stop());
  assert.deepEqual(opened, ["website"]);
  assert.deepEqual(shell.inspect().agents, ["customer"]);
  assert.deepEqual(shell.inspect().channels, ["website"]);
  assert.equal(
    (await shell.invokeAgent("customer", "hello", options)).text,
    "Hello from mock AI",
  );

  await assert.rejects(shell.invokeAgent("business", "hello", options), {
    code: "AGENT_NOT_FOUND",
  });
});

test("an optional listener follows its event source in and out of the host", async (t) => {
  const payments = block("payments", {
    events: [{ type: "payment.received", schema: fields({}) }],
  });

  for (const enabled of [true, false]) {
    let received = 0;
    const audit = block("audit", {
      eventHandlers: [
        {
          id: "audit-payment",
          type: "payment.received",
          optional: true,
          handler() {
            received++;
          },
        },
      ],
    });

    const shell = assemble(
      { modules: [audit, payments, calculator] },
      { configuration: { modules: { payments: { enabled } } } },
    );

    await shell.start();
    t.after(() => shell.stop());
    const payment = shell.dispatch(
      { type: "payment.received", data: {} },
      options,
    );

    if (enabled) assert.equal((await payment).status, "succeeded");
    else await assert.rejects(payment, { code: "EVENT_NOT_FOUND" });
    assert.equal(received, enabled ? 1 : 0);
    const { output } = await shell.executeTool(
      "calculator.add",
      { a: 1, b: 2 },
      options,
    );

    assert.equal(output.result, 3);
  }
});

test("configuration mistakes name the block, the cause and the accepted values", () => {
  /** Create settings that switch one block off. */
  const off = (section, id) => ({
    configuration: { [section]: { [id]: { enabled: false } } },
  });

  const listener = block("audit", {
    eventHandlers: [{ id: "log", type: "payment.received", handler() {} }],
  });

  const configured = block("welcome", {
    configSchema: fields({ message: label }),
  });

  for (const [blocks, settings, code, message] of [
    [
      assistants,
      off("modules", "calculator"),
      "TOOL_NOT_FOUND",
      "agent business allows calculator.add, but module calculator is disabled",
    ],
    [
      { ...assistants, modules: [greeter] },
      {},
      "TOOL_NOT_FOUND",
      "agent business allows calculator.add, but no tool with that ID is registered",
    ],
    [
      { ...assistants, adapters: [mockKnowledge([])] },
      {},
      "MISSING_CAPABILITY",
      "agent customer uses mock-ai, but no adapter with that ID has a generate() method",
    ],
    [
      { modules: [reporting, block("source", { provides: ["records.read"] })] },
      off("modules", "source"),
      "MISSING_CAPABILITY",
      "reporting requires records.read, but module source is disabled",
    ],
    [
      {
        modules: [reporting, block("source", { provides: ["records.read"] })],
        adapters: [rows],
      },
      {},
      "DUPLICATE_REGISTRATION",
      "records.read is provided by both rows and source",
    ],
    [
      { modules: [listener] },
      {},
      "EVENT_NOT_FOUND",
      "event handler log listens to payment.received, but no module declares it",
    ],
    [
      {
        modules: [
          block("one", { provides: ["x"], requires: [{ capability: "y" }] }),
          block("two", { provides: ["y"], requires: [{ capability: "x" }] }),
        ],
      },
      {},
      "DEPENDENCY_CYCLE",
      "one -> two -> one",
    ],
    [
      { modules: [configured] },
      {},
      "INVALID_CONFIGURATION",
      "module welcome config: must have required property 'message'",
    ],
    [
      { modules: [calculator] },
      off("agents", "bussiness"),
      "AGENT_NOT_FOUND",
      "configuration names agent bussiness, but it is not registered",
    ],
    [
      {},
      off("channels", "inbox"),
      "CHANNEL_NOT_FOUND",
      "configuration names channel inbox, but it is not registered",
    ],
  ])
    assert.throws(assemble(blocks, settings).validate, { code, message });

  const shell = createShellKit();
  assert.throws(() => shell.registerAgent({ ...business, limit: {} }), {
    message: "agent business: must NOT have additional properties (limit)",
  });

  assert.throws(() => shell.registerModule(undefined), {
    code: "INVALID_CONFIGURATION",
    message: "module: must be object",
  });

  shell.registerModule(greeter);
  assert.throws(() => shell.registerModule(greeter), {
    code: "DUPLICATE_REGISTRATION",
    message: "module greeter is already registered",
  });
});

test("connections show what depends on a block before it is removed", () => {
  const shell = assemble({
    ...assistants,
    modules: [greeter, calculator, reporting],
    adapters: [...assistants.adapters, rows],
  });

  /** List what depends on one block. */
  const dependents = (provider) =>
    shell
      .connections()
      .filter((item) => item.provider === provider)
      .map(({ type, id, needs }) => [type, id, needs]);

  assert.deepEqual(dependents("calculator"), [
    ["agent", "business", "calculator.add"],
  ]);

  assert.deepEqual(dependents("rows"), [
    ["module", "reporting", "records.read"],
  ]);

  assert.deepEqual(dependents("mock-knowledge"), [
    ["tool", "knowledge.search", "knowledge.search"],
  ]);

  assert.deepEqual(
    shell.connections().find((item) => item.needs === "messaging.send"),
    {
      type: "module",
      id: "reporting",
      needs: "messaging.send",
      provider: undefined,
      optional: true,
    },
  );

  shell.connections().length = 0;
  assert.ok(shell.connections().length);
});

test("setup order follows dependencies first and registration order second", async () => {
  const names = ["consumer", "source", "alone"];
  for (const registered of [names, names.toReversed()]) {
    const calls = [];
    const parts = {
      consumer: { requires: [{ capability: "x" }] },
      source: { provides: ["x"] },
      alone: {},
    };

    const shell = assemble({
      modules: registered.map((id) =>
        block(id, {
          ...parts[id],
          setup: () => void calls.push(id),
          dispose: () => calls.push("-" + id),
        }),
      ),
    });

    await shell.start();
    await shell.stop();
    const order =
      registered === names
        ? ["source", "consumer", "alone"]
        : ["alone", "source", "consumer"];

    assert.deepEqual(calls, [
      ...order,
      ...order.toReversed().map((id) => "-" + id),
    ]);
  }
});

test("a block receives only the services it declared", async (t) => {
  let received;
  const shell = assemble({
    adapters: [rows, { id: "vault", capability: "secrets.read", service: {} }],
    modules: [
      block("feature", {
        requires: [
          { capability: "records.read" },
          { capability: "messaging.send", optional: true },
        ],
        setup: ({ dependencies }) => void (received = dependencies),
      }),
    ],
  });

  await shell.start();
  t.after(() => shell.stop());
  assert.deepEqual(Object.keys(received), ["records.read", "messaging.send"]);
  assert.equal(received["messaging.send"], undefined);
});
