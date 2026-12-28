// Remove one grant or binding at a time. A single missing check must stop the work.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createShellKit } from "@shellkit/core";
import { fields } from "@shellkit/contracts";
import { knowledgeSearch } from "@shellkit/examples";
import { httpService } from "@shellkit/http";
import { mockAI, mockKnowledge } from "@shellkit/testing";

const denied = { code: "PERMISSION_DENIED" };
const inputSchema = fields({ target: { type: "string" } });

/**
 * Describe a write that counts its executions.
 * @param {string} id - Tool ID.
 * @param {string[]} calls - Receives the ID of each execution.
 */
const write = (id, calls) => ({
  id,
  name: id,
  description: "Record one simulated write",
  inputSchema,
  requiredPermissions: ["demo.write"],
  sideEffect: "internal-write",
  handler: () => void calls.push(id),
});

const profile = {
  name: "Writer",
  instructions: "Propose the write.",
  aiProvider: "mock-ai",
  allowedTools: ["demo.first"],
  permissions: ["tools.execute", "demo.write"],
};

test("an approval is valid only for the reviewed tool and agent", async (t) => {
  const calls = [];
  const input = { target: "record-1" };
  const shell = createShellKit({
    configuration: { requireIndependentReviewer: true },
    summarize: (tool, { target }) => ({ tool, target }),
  });

  for (const id of ["demo.first", "demo.second"])
    shell.registerTool(write(id, calls));
  shell.registerAdapter(
    mockAI(({ results }) =>
      results.length
        ? { type: "final", text: "done" }
        : { type: "tool", tool: "demo.first", input },
    ),
  );

  for (const id of ["one", "two"]) shell.registerAgent({ ...profile, id });
  await shell.start();
  t.after(() => shell.stop());
  const options = {
    principal: {
      id: "writer",
      permissions: [
        ...profile.permissions,
        "agents.invoke",
        "agents.one",
        "agents.two",
      ],
    },
  };

  const reviewer = { id: "reviewer", permissions: ["approvals.resolve"] };
  const mismatch = { code: "APPROVAL_MISMATCH" };

  const { approvalId } = await shell.invokeAgent("one", "Write", options);
  assert.deepEqual(shell.listApprovals(reviewer)[0].arguments, {
    tool: "demo.first",
    target: "record-1",
  });

  shell.resolveApproval(approvalId, "approve", reviewer);
  const approved = { ...options, approvalId };
  await assert.rejects(shell.invokeAgent("two", "Write", approved), mismatch);
  await assert.rejects(
    shell.executeTool("demo.first", input, approved),
    mismatch,
  );

  const direct = await shell.executeTool("demo.first", input, options);
  shell.resolveApproval(direct.approvalId, "approve", reviewer);
  await assert.rejects(
    shell.executeTool("demo.second", input, {
      ...options,
      approvalId: direct.approvalId,
    }),
    mismatch,
  );

  assert.deepEqual(calls, []);

  // The refused attempts did not use up the review.
  assert.equal(
    (await shell.invokeAgent("one", "Write", approved)).text,
    "done",
  );

  assert.deepEqual(calls, ["demo.first"]);
});

test("publishing needs the grant for that exact event type", async (t) => {
  let received = 0;
  const shell = createShellKit();
  shell.registerModule({
    id: "orders",
    name: "Orders",
    version: "0.1.0",
    events: [{ type: "order.created", schema: fields({}) }],
    eventHandlers: [
      { id: "count", type: "order.created", handler: () => void received++ },
    ],
  });

  await shell.start();
  t.after(() => shell.stop());

  /** Send the event with only these permissions. */
  const publish = (permissions) =>
    shell.dispatch(
      { type: "order.created", data: {} },
      { principal: { id: "publisher", permissions } },
    );

  await assert.rejects(publish(["events.publish"]), denied);
  await assert.rejects(
    publish(["events.publish", "events.order.deleted"]),
    denied,
  );

  await assert.rejects(publish(["events.order.created"]), denied);
  assert.equal(received, 0);
  await publish(["events.publish", "events.order.created"]);
  assert.equal(received, 1);
});

test("reading history and reviews needs an explicit grant", async (t) => {
  const shell = createShellKit();
  await shell.start();
  t.after(() => shell.stop());
  const user = { id: "user", permissions: ["tools.execute"] };
  assert.throws(() => shell.history(user), denied);
  assert.throws(() => shell.listApprovals(user), denied);
  assert.throws(() => shell.resolveApproval("any", "approve", user), denied);
});

test("an agent cannot search a collection missing from its profile", async (t) => {
  const shell = createShellKit();
  shell.registerTool(knowledgeSearch);
  shell.registerAdapter(
    mockKnowledge([
      {
        sourceId: "salaries",
        title: "Salaries",
        collection: "internal",
        text: "Private hours",
      },
    ]),
  );

  shell.registerAdapter(
    mockAI(({ results }) =>
      results.length
        ? { type: "final", text: results[0].output[0].title }
        : {
            type: "tool",
            tool: "knowledge.search",
            input: { query: "hours", collection: "internal" },
          },
    ),
  );

  const permissions = [
    "tools.execute",
    "knowledge.search",
    "knowledge.internal.read",
  ];

  const agent = {
    ...profile,
    allowedTools: ["knowledge.search"],
    permissions,
  };

  // Both profiles hold the read grant. Only the collection list differs.
  shell.registerAgent({
    ...agent,
    id: "one",
    knowledgeCollections: ["public"],
  });

  shell.registerAgent({
    ...agent,
    id: "two",
    knowledgeCollections: ["internal"],
  });

  await shell.start();
  t.after(() => shell.stop());
  const options = {
    principal: {
      id: "staff",
      permissions: [
        ...permissions,
        "agents.invoke",
        "agents.one",
        "agents.two",
      ],
    },
  };

  await assert.rejects(shell.invokeAgent("one", "Hours?", options), denied);
  assert.equal(
    (await shell.invokeAgent("two", "Hours?", options)).text,
    "Salaries",
  );
});

test("a channel refuses an unknown sender before calling the model", async (t) => {
  let receive;
  let prompts = 0;
  const shell = createShellKit();
  shell.registerAdapter(
    mockAI(() => {
      prompts++;
      return { type: "final", text: "hello" };
    }),
  );

  shell.registerAgent({ ...profile, id: "one", allowedTools: [] });
  shell.registerChannel({
    id: "inbox",
    identify: (id) =>
      id === "known"
        ? { id, permissions: ["agents.invoke", "agents.one"] }
        : undefined,
    setup: (callback) => void (receive = callback),
  });

  await shell.start();
  t.after(() => shell.stop());
  /** Send a channel message as this sender. */
  const send = (externalId) =>
    receive({ agentId: "one", externalId, message: "Hi" });
  await assert.rejects(send("stranger"), denied);
  assert.equal(prompts, 0);
  assert.equal((await send("known")).text, "hello");
});

test("live objects are refused with a clear error at every data boundary", async (t) => {
  const calls = [];
  const shell = createShellKit();
  shell.registerModule({
    id: "demo",
    name: "Demo",
    version: "0.1.0",
    tools: [
      {
        ...write("demo.read", calls),
        sideEffect: "read-only",
        inputSchema: {},
        handler: () => {
          calls.push("demo.read");
          return { callback() {} };
        },
      },
    ],
    events: [{ type: "demo.event", schema: {} }],
  });

  await shell.start();
  t.after(() => shell.stop());
  const options = {
    principal: {
      id: "user",
      permissions: [
        "tools.execute",
        "demo.write",
        "events.publish",
        "events.demo.event",
      ],
    },
  };

  const live = { callback() {} };
  await assert.rejects(shell.executeTool("demo.read", live, options), {
    code: "INVALID_INPUT",
    message: "tool input must contain only plain data, without functions",
  });

  await assert.rejects(
    shell.dispatch({ type: "demo.event", data: live }, options),
    { code: "INVALID_INPUT", message: /^event must contain only plain data/ },
  );

  assert.deepEqual(calls, []);
  await assert.rejects(shell.executeTool("demo.read", {}, options), {
    code: "INVALID_OUTPUT",
    message: /^tool output must contain only plain data/,
  });
});

test("GET endpoints send simple values and refuse nested ones", async (t) => {
  const urls = [];
  const server = createServer((request, response) => {
    urls.push(request.url);
    response.end("{}");
  }).listen(0, "127.0.0.1");

  await once(server, "listening");
  t.after(() => server.close());
  const client = httpService({
    baseURL: "http://127.0.0.1:" + server.address().port,
    allowPrivate: true,
    endpoints: { find: { method: "GET", path: "/orders", schema: {} } },
  });

  await client.request("find", { name: "a&b=c", page: 2, open: true });
  await assert.rejects(client.request("find", { filter: { owner: "x" } }), {
    code: "INVALID_INPUT",
  });

  assert.deepEqual(urls, ["/orders?name=a%26b%3Dc&page=2&open=true"]);
});
