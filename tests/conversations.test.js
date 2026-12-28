// Test the actual prompts seen by a local provider, including concurrent and interrupted turns.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import { createApi } from "@shellkit/api";
import { calculator, knowledgeSearch } from "@shellkit/examples";
import { memoryStorage, mockAI, mockKnowledge } from "@shellkit/testing";

const agent = {
  id: "helper",
  name: "Helper",
  instructions: "Use approved operations.",
  aiProvider: "mock-ai",
  allowedTools: ["calculator.add"],
  permissions: ["tools.execute", "calculator.execute"],
};

const principal = {
  id: "person",
  permissions: ["agents.invoke", "agents.helper", ...agent.permissions],
};

const options = { principal, conversationId: "thread" };
const reply = { type: "final", text: "ok" };

const proposal = {
  type: "tool",
  tool: "calculator.add",
  input: { a: 2, b: 3 },
};

/**
 * Build a host that exposes incoming message text to assertions, never to the execution log.
 * @param {import('node:test').TestContext} t - Current test.
 * @param {object} settings - Optional profile limits and scripted provider decisions.
 */
async function fixture(
  t,
  { limits = {}, respond = () => reply, storage, channels = [] } = {},
) {
  const shell = createShellKit({ storage });
  const prompts = [];
  shell.registerModule(calculator);
  shell.registerAgent({ ...agent, limits });
  shell.registerAdapter(
    mockAI((prompt) => {
      prompts.push(prompt.messages.map((item) => item.text));
      return respond(prompt);
    }),
  );

  for (const channel of channels) shell.registerChannel(channel);
  await shell.start();
  t.after(() => shell.stop());
  return {
    shell,
    prompts,
    ask: (text, overrides = {}) =>
      shell.invokeAgent(agent.id, text, { ...options, ...overrides }),
  };
}

test("registered channels, JavaScript and REST isolate matching thread IDs", async (t) => {
  const receivers = new Map();
  const channels = ["host", "rest"].map((id) => ({
    id,
    identify: () => principal,
    setup: (receive) => receivers.set(id, receive),
  }));

  const { shell, prompts, ask } = await fixture(t, { channels });
  const api = await createApi(shell, { authenticate: () => principal });
  t.after(() => api.close());

  /** Send a message in one conversation. */
  const send = (id, message) =>
    receivers.get(id)({
      agentId: agent.id,
      externalId: "verified",
      conversationId: "thread",
      message,
    });

  /** Send a message over REST. */
  const post = (message) =>
    api.inject({
      method: "POST",
      url: "/api/v1/agents/helper/chat",
      payload: { message, conversationId: "thread" },
    });

  await ask("local");
  await send("host", "first channel");
  await send("rest", "second channel");
  assert.equal((await post("http")).statusCode, 200);
  assert.deepEqual(prompts, [
    ["local"],
    ["first channel"],
    ["second channel"],
    ["http"],
  ]);

  await send("host", "more");
  await post("again");
  assert.deepEqual(prompts.slice(-2), [
    ["first channel", "ok", "more"],
    ["http", "ok", "again"],
  ]);
});

test("host scopes are validated and cannot be selected through the REST body", async (t) => {
  const { shell, prompts, ask } = await fixture(t);
  await ask("private", { conversationScope: "inbox" });
  await ask("other", { conversationScope: "dashboard" });
  await assert.rejects(ask("bad", { conversationScope: "../bad" }), {
    code: "INVALID_INPUT",
  });

  const api = await createApi(shell, { authenticate: () => principal });
  t.after(() => api.close());
  const result = await api.inject({
    method: "POST",
    url: "/api/v1/agents/helper/chat",
    payload: {
      message: "try",
      conversationScope: "inbox",
      conversationId: "thread",
    },
  });

  assert.equal(result.statusCode, 400);
  assert.deepEqual(prompts, [["private"], ["other"]]);
});

test("changed grants discard old turns even if original permissions return", async (t) => {
  const { prompts, ask } = await fixture(t);
  await ask("first");
  await ask("reordered", {
    principal: {
      ...principal,
      permissions: [...principal.permissions].reverse(),
    },
  });

  await ask("restricted", {
    principal: {
      id: principal.id,
      permissions: ["agents.invoke", "agents.helper"],
    },
  });

  await ask("restored");
  assert.deepEqual(prompts, [
    ["first"],
    ["first", "ok", "reordered"],
    ["restricted"],
    ["restored"],
  ]);
});

test("reduced agent access discards saved answers, even with unchanged permissions", async (t) => {
  const full = {
    ...agent,
    allowedTools: ["calculator.add", "knowledge.search"],
    knowledgeCollections: ["handbook", "salaries"],
  };

  /**
   * Restart with a changed agent on the same storage and ask again.
   * @param {object} changes - Agent settings that differ after the restart.
   * @returns {Promise<string[]>} Messages the model receives.
   */
  async function askAfterRestart(changes) {
    const storage = memoryStorage();
    let messages = [];
    for (const profile of [full, { ...full, ...changes }]) {
      const shell = createShellKit({ storage });
      shell.registerModule(calculator);
      shell.registerTool(knowledgeSearch);
      shell.registerAdapter(mockKnowledge([]));
      shell.registerAgent(profile);
      shell.registerAdapter(
        mockAI((prompt) => {
          messages = prompt.messages.map((item) => item.text);
          return { type: "final", text: "private answer" };
        }),
      );

      await shell.start();
      t.after(() => shell.stop());
      await shell.invokeAgent(agent.id, "question", options);
    }

    return messages;
  }

  const remembered = ["question", "private answer", "question"];
  assert.deepEqual(await askAfterRestart({}), remembered);
  assert.deepEqual(
    await askAfterRestart({
      allowedTools: [...full.allowedTools].reverse(),
      knowledgeCollections: [...full.knowledgeCollections].reverse(),
    }),
    remembered,
  );

  for (const changes of [
    { allowedTools: ["calculator.add"] },
    { knowledgeCollections: ["handbook"] },
    { knowledgeCollections: undefined },
  ])
    assert.deepEqual(await askAfterRestart(changes), ["question"]);
});

test("history is bounded in complete pairs and ignores failed provider turns", async (t) => {
  const { prompts, ask } = await fixture(t, {
    limits: { maxHistoryTurns: 1 },
    respond: ({ messages }) => {
      if (messages.at(-1).text === "broken") throw Error("fixture");
      return reply;
    },
  });

  await ask("one");
  await ask("two");
  await assert.rejects(ask("broken"), { code: "PROVIDER_ERROR" });
  await ask("three");
  assert.deepEqual(prompts.at(-1), ["two", "ok", "three"]);
});

test("zero history and anonymous turns never persist conversation text", async (t) => {
  for (const [limits, overrides] of [
    [{ maxHistoryTurns: 0 }, {}],
    [{}, { conversationId: undefined }],
  ]) {
    const records = new Map();
    const { prompts, ask } = await fixture(t, { limits, storage: records });
    await ask("no retention", overrides);
    await ask("again", overrides);
    assert.deepEqual(prompts, [["no retention"], ["again"]]);
    assert.doesNotMatch(JSON.stringify([...records]), /no retention/);
  }
});

test("malformed stored turns are rejected before provider access", async (t) => {
  const records = new Map();
  const { prompts, ask } = await fixture(t, { storage: records });
  await ask("first");
  const key = [...records.keys()].find((id) => id !== "history");
  records.set(key, [{ role: "system", text: "not a stored turn" }]);
  await assert.rejects(ask("second"), { code: "INVALID_CONVERSATION" });
  assert.equal(prompts.length, 1);
});

test("cancellation releases the thread lock and late provider replies cannot overwrite new turns", async (t) => {
  const entered = Promise.withResolvers(),
    late = Promise.withResolvers();
  const controller = new AbortController();
  const { prompts, ask } = await fixture(t, {
    respond: ({ messages }) => {
      if (messages.at(-1).text === "blocked") {
        entered.resolve();
        return late.promise;
      }

      return reply;
    },
  });

  const blocked = ask("blocked", { signal: controller.signal });
  await entered.promise;
  await assert.rejects(ask("competing"), { code: "CONVERSATION_BUSY" });
  await ask("parallel", { conversationId: "other" });
  controller.abort();
  await assert.rejects(blocked, { code: "EXECUTION_CANCELLED" });
  await ask("replacement");
  late.resolve({ type: "final", text: "stale" });
  await late.promise;
  await ask("after");
  assert.deepEqual(prompts.at(-1), ["replacement", "ok", "after"]);
});

test("no tool runs when there is no iteration left to consume its result", async (t) => {
  const { ask, shell } = await fixture(t, {
    limits: { maxIterations: 1 },
    respond: () => proposal,
  });

  await assert.rejects(ask("run"), { code: "ITERATION_LIMIT" });
  const history = shell.history({
    id: "auditor",
    permissions: ["executions.read"],
  });

  assert.deepEqual(
    history.map((entry) => entry.kind),
    ["agent"],
  );
});

test("a storage adapter returning a different valid thread fails closed", async (t) => {
  const storage = new Map();
  const { ask, prompts } = await fixture(t, { storage });
  await ask("private");
  const source = [...storage.keys()].find((id) => id !== "history");
  await ask("unrelated", { conversationId: "other" });
  const target = [...storage.keys()].find(
    (id) => id !== "history" && id !== source,
  );

  storage.set(target, storage.get(source));
  await assert.rejects(ask("next", { conversationId: "other" }), {
    code: "INVALID_CONVERSATION",
  });

  assert.equal(prompts.length, 2);
});

test("a pending approval does not enter history until a fresh approved turn succeeds", async (t) => {
  const shell = createShellKit();
  const seen = [];
  shell.registerModule({
    ...calculator,
    tools: [{ ...calculator.tools[0], approval: true }],
  });

  shell.registerAgent(agent);
  shell.registerAdapter(
    mockAI(({ messages, results }) => {
      seen.push(messages.map((item) => item.text));
      if (messages.at(-1).text === "follow up") return reply;
      return results.length
        ? { type: "final", text: String(results[0].output.result) }
        : proposal;
    }),
  );

  await shell.start();
  t.after(() => shell.stop());
  const pending = await shell.invokeAgent(agent.id, "first request", options);
  assert.equal(pending.status, "awaiting_approval");
  shell.resolveApproval(pending.approvalId, "approve", {
    id: "reviewer",
    permissions: ["approvals.resolve"],
  });

  const completed = await shell.invokeAgent(agent.id, "approved request", {
    ...options,
    approvalId: pending.approvalId,
  });

  assert.equal(completed.text, "5");
  await shell.invokeAgent(agent.id, "follow up", options);
  assert.deepEqual(seen.at(-1), ["approved request", "5", "follow up"]);
});

test("the provider receives actual results but no further tools when either budget runs out", async (t) => {
  for (const limits of [{ maxIterations: 2 }, { maxToolCalls: 1 }]) {
    const requests = [];
    const { ask } = await fixture(t, {
      limits,
      respond: (prompt) => {
        requests.push(prompt);
        return prompt.results.length ? reply : proposal;
      },
    });

    assert.equal((await ask("add")).text, "ok");
    assert.equal(requests[0].tools.length, 1);
    assert.deepEqual(requests[1].tools, []);
    assert.deepEqual(requests[1].results[0].output, { result: 5 });
  }
});
