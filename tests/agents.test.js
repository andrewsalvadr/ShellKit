// Model proposals are untrusted even when the caller has broader access.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { createShellKit } from "@shellkit/core";
import { ShellKitError } from "@shellkit/contracts";
import { mockAI, mockKnowledge } from "@shellkit/testing";
import {
  customer,
  business,
  greeter,
  calculator,
  knowledgeSearch,
  consoleChannel,
} from "@shellkit/examples";

const principal = {
  id: "owner",
  permissions: [
    "agents.invoke",
    "agents.customer",
    "agents.business",
    ...business.permissions,
    "greeter.use",
  ],
};

const options = { principal, conversationId: "same" };
const add = { type: "tool", tool: "calculator.add", input: { a: 2, b: 3 } };

const sources = ["public", "internal"].map((collection) => ({
  sourceId: collection,
  title: "Hours",
  collection,
  text: "hours " + collection,
}));

/** Build a fresh host with the same modules for each adversarial script. */
async function host(script, limits = {}, channel) {
  const shell = createShellKit();
  shell.registerModule(calculator);
  shell.registerModule(greeter);
  shell.registerAdapter(mockKnowledge(sources));
  shell.registerTool(knowledgeSearch);
  shell.registerAdapter(mockAI(script));
  shell.registerAgent(customer);
  shell.registerAgent({ ...business, limits });
  if (channel) shell.registerChannel(channel);
  await shell.start();
  return shell;
}

test("tool definitions, results and conversations stay scoped", async () => {
  const prompts = [];
  const shell = await host((prompt) => {
    prompts.push(prompt);
    return prompt.tools.some((t) => t.id === add.tool) && !prompt.results.length
      ? add
      : { type: "final", text: JSON.stringify(prompt.results) };
  });

  assert.match(
    (await shell.invokeAgent("business", "private", options)).text,
    /"result":5/,
  );

  await shell.invokeAgent("customer", "public", options);
  assert.doesNotMatch(JSON.stringify(prompts.at(-1)), /private|calculator/);
  await shell.invokeAgent("business", "more", options);
  assert.match(JSON.stringify(prompts.at(-1)), /private/);
  await shell.invokeAgent("business", "another", {
    ...options,
    principal: { ...principal, id: "other" },
  });

  assert.doesNotMatch(JSON.stringify(prompts.at(-1)), /private/);
  await assert.rejects(
    shell.invokeAgent("business", "bad", { ...options, conversationId: "../" }),
    { code: "INVALID_INPUT" },
  );

  await shell.stop();
});

for (const [name, script, agent, limits, code] of [
  ["allowlist", [add], "customer", {}, "PERMISSION_DENIED"],
  ["arguments", [{ ...add, input: {} }], "business", {}, "INVALID_INPUT"],
  [
    "invalid model envelope",
    [{ ...add, permissions: ["admin"] }],
    "business",
    {},
    "PROVIDER_ERROR",
  ],
  ["provider failure", [Error("secret")], "business", {}, "PROVIDER_ERROR"],
  ["iteration cap", [add], "business", { maxIterations: 1 }, "ITERATION_LIMIT"],
  ["tool cap", [add], "business", { maxToolCalls: 1 }, "TOOL_LIMIT"],
])
  test(name, async () => {
    const shell = await host(script, limits);
    await assert.rejects(shell.invokeAgent(agent, "go", options), { code });
    await shell.stop();
  });

test("caller grants and collection allowlists both apply", async () => {
  const shell = await host(({ messages, results }) =>
    results.length
      ? { type: "final", text: JSON.stringify(results[0].output) }
      : {
          type: "tool",
          tool: "knowledge.search",
          input: { query: "hours", collection: messages.at(-1).text },
        },
  );

  await assert.rejects(shell.invokeAgent("customer", "internal", options), {
    code: "PERMISSION_DENIED",
  });

  assert.match(
    (await shell.invokeAgent("customer", "public", options)).text,
    /"sourceId":"public"/,
  );

  assert.match(
    (await shell.invokeAgent("business", "internal", options)).text,
    /hours internal/,
  );

  await assert.rejects(
    shell.invokeAgent("business", "internal", {
      principal: {
        ...principal,
        permissions: principal.permissions.filter(
          (p) => !p.includes("internal"),
        ),
      },
    }),
    { code: "PERMISSION_DENIED" },
  );

  await shell.stop();
});

test("console translates input using a fixed local identity", async () => {
  const input = new PassThrough(),
    reply = Promise.withResolvers();
  const shell = await host(
    undefined,
    {},
    consoleChannel("customer", principal, input, reply.resolve),
  );

  input.write("hi\n");
  assert.equal((await reply.promise).text, "Hello from mock AI");
  await shell.stop();
});

test("timeouts, cancellation, bounded retry and idempotency", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shell = createShellKit();
  const base = calculator.tools[0];
  let count = 0;
  shell.registerTool({
    ...base,
    timeoutMs: 50,
    handler: () => new Promise(() => {}),
  });

  shell.registerTool({
    ...base,
    id: "retry.add",
    retries: 1,
    handler: () => {
      if (!count++) throw new ShellKitError("PROVIDER_ERROR");
      return { result: 5 };
    },
  });

  await shell.start();
  const pending = shell.executeTool(add.tool, add.input, options);
  await Promise.resolve();
  t.mock.timers.tick(50);
  await assert.rejects(pending, { code: "EXECUTION_TIMEOUT" });
  await assert.rejects(
    shell.executeTool(add.tool, add.input, {
      ...options,
      signal: AbortSignal.abort(),
    }),
    { code: "EXECUTION_CANCELLED" },
  );

  const keyed = { ...options, idempotencyKey: "key" };
  assert.equal(
    (await shell.executeTool("retry.add", add.input, keyed)).output.result,
    5,
  );

  await assert.rejects(shell.executeTool("retry.add", add.input, keyed), {
    code: "DUPLICATE_ACTION",
  });

  await shell.stop();
});

test("provider deadline blocks a late proposal", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const started = Promise.withResolvers(),
    proposal = Promise.withResolvers();
  const shell = await host(
    () => {
      started.resolve();
      return proposal.promise;
    },
    { timeoutMs: 20 },
  );

  const call = shell.invokeAgent("business", "go", options);
  await started.promise;
  t.mock.timers.tick(20);
  await assert.rejects(call, { code: "EXECUTION_TIMEOUT" });
  proposal.resolve(add);
  await shell.stop();
  assert.deepEqual(
    shell
      .history({ id: "audit", permissions: ["executions.read"] })
      .map((e) => e.status),
    ["timed_out"],
  );
});
