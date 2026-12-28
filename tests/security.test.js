// Exercise authorization boundaries with synthetic identities, local fixtures and Fastify injection.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PassThrough } from "node:stream";
import { createShellKit, ShellKitError } from "@shellkit/core";
import { createApi, bearer } from "@shellkit/api";
import { calculator, consoleChannel } from "@shellkit/examples";
import { mockAI } from "@shellkit/testing";
import { fields } from "@shellkit/contracts";

const input = { a: 2, b: 3 };
const grants = ["tools.execute", "calculator.execute"];
const guest = { id: "guest", permissions: [] };
const denied = { code: "PERMISSION_DENIED" };

const write = {
  ...calculator.tools[0],
  id: "demo.write",
  sideEffect: "internal-write",
};

test("missing or malformed callers are denied consistently across execution methods", async (t) => {
  const shell = createShellKit();
  shell.registerModule(calculator);
  await shell.start();
  t.after(() => shell.stop());
  for (const options of [
    undefined,
    null,
    {},
    { principal: { id: "user", permissions: grants, role: "admin" } },
    { principal: { id: "user", permissions: "tools.execute" } },
  ]) {
    await assert.rejects(
      shell.executeTool("calculator.add", input, options),
      denied,
    );

    await assert.rejects(shell.invokeAgent("demo", "hello", options), denied);
    await assert.rejects(
      shell.dispatch({ type: "event", data: {} }, options),
      denied,
    );
  }
});

test("callers without execution grants receive the same denial for unknown and registered IDs", async (t) => {
  const shell = createShellKit();
  shell.registerModule(calculator);
  shell.registerAdapter(mockAI());
  shell.registerAgent({
    id: "demo",
    name: "Demo",
    instructions: "Answer",
    aiProvider: "mock-ai",
    allowedTools: [],
    permissions: [],
  });

  await shell.start();
  t.after(() => shell.stop());
  for (const id of ["calculator.add", "missing.tool"])
    await assert.rejects(
      shell.executeTool(id, input, { principal: guest }),
      denied,
    );

  for (const id of ["demo", "unknown"])
    await assert.rejects(
      shell.invokeAgent(id, "hello", { principal: guest }),
      denied,
    );

  await assert.rejects(
    shell.invokeAgent("unknown", "hello", {
      principal: {
        id: "operator",
        permissions: ["agents.invoke", "agents.unknown"],
      },
    }),
    { code: "AGENT_NOT_FOUND" },
  );
});

test("approval separation rejects both decisions by the requesting ID and rechecks policy", async (t) => {
  let permitted = true;
  const shell = createShellKit({
    configuration: { requireIndependentReviewer: true },
    policy: () => permitted,
  });

  shell.registerTool(write);
  await shell.start();
  t.after(() => shell.stop());
  const principal = {
    id: "requester",
    permissions: [...grants, "approvals.resolve"],
  };

  const reviewer = { id: "reviewer", permissions: ["approvals.resolve"] };
  const { approvalId } = await shell.executeTool(write.id, input, {
    principal,
  });

  for (const decision of ["approve", "reject"])
    assert.throws(
      () =>
        shell.resolveApproval(approvalId, decision, structuredClone(principal)),
      denied,
    );

  assert.equal(shell.listApprovals(reviewer)[0].status, "pending");
  shell.resolveApproval(approvalId, "approve", reviewer);
  permitted = false;
  await assert.rejects(
    shell.executeTool(write.id, input, { principal, approvalId }),
    denied,
  );

  assert.equal(shell.listApprovals(reviewer)[0].status, "approved");
  permitted = true;
  assert.equal(
    (await shell.executeTool(write.id, input, { principal, approvalId }))
      .status,
    "succeeded",
  );
});

test("HTTP approval separation uses authenticated identities even with multiple tokens", async (t) => {
  const shell = createShellKit({
    configuration: { requireIndependentReviewer: true },
  });

  shell.registerTool(write);
  await shell.start();
  const requester = randomUUID(),
    alternate = randomUUID(),
    reviewer = randomUUID();

  const accounts = new Map([
    [requester, { id: "one", permissions: grants }],
    [alternate, { id: "one", permissions: ["approvals.resolve"] }],
    [reviewer, { id: "two", permissions: ["approvals.resolve"] }],
  ]);

  const api = await createApi(shell, { authenticate: bearer(accounts) });
  t.after(() => api.close());

  /** Send one request with this token. */
  const post = (path, token, payload) =>
    api.inject({
      method: "POST",
      url: "/api/v1/" + path,
      headers: { authorization: "Bearer " + token },
      payload,
    });

  const { approvalId } = (
    await post("tools/demo.write/execute", requester, { input })
  ).json().data;

  const path = "approvals/" + approvalId + "/resolve";
  assert.equal(
    (await post(path, alternate, { decision: "approve" })).statusCode,
    403,
  );

  assert.equal(
    (await post(path, reviewer, { decision: "approve" })).json().data
      .reviewerId,
    "two",
  );
});

test("extension diagnostics stay out of event responses and history", async (t) => {
  const shell = createShellKit();
  const diagnostic = new ShellKitError(
    "PRIVATE_UPSTREAM_CODE",
    "private detail",
  );

  shell.registerModule({
    id: "sample",
    name: "Sample",
    version: "0.1.0",
    events: [{ type: "demo", schema: fields({}) }],
    eventHandlers: [
      {
        type: "demo",
        id: "listener",
        handler() {
          throw diagnostic;
        },
      },
    ],
  });

  await shell.start();
  const principal = {
    id: "tester",
    permissions: ["events.publish", "events.demo", "executions.read"],
  };

  const api = await createApi(shell, { authenticate: () => principal });
  t.after(() => api.close());
  const response = await api.inject({
    method: "POST",
    url: "/api/v1/events",
    payload: { id: "one", type: "demo", data: {} },
  });

  assert.equal(response.json().data.outcomes[0].error, "EXECUTION_FAILED");
  const history = await api.inject({
    method: "GET",
    url: "/api/v1/executions",
  });

  assert.doesNotMatch(
    response.body + history.body,
    /PRIVATE_UPSTREAM_CODE|private detail/,
  );
});

test("console replies do not forward custom error codes", async (t) => {
  const input = new PassThrough(),
    reply = Promise.withResolvers();
  const channel = consoleChannel("example", guest, input, reply.resolve);
  t.after(() => channel.dispose());
  channel.setup(async () => {
    throw new ShellKitError("PRIVATE_UPSTREAM_CODE", "private detail");
  });

  input.write("hello\n");
  assert.deepEqual(await reply.promise, { error: "EXECUTION_FAILED" });
});

test("HTTP requests use the identity verified at authentication time", async (t) => {
  const shell = createShellKit();
  shell.registerModule(calculator);
  await shell.start();
  const account = structuredClone(guest);
  const authenticated = Promise.withResolvers();
  const api = await createApi(shell, {
    authenticate: () => {
      authenticated.resolve();
      return account;
    },
  });

  t.after(() => api.close());
  // A host can refresh its account cache while Fastify is parsing the body.
  const body = new PassThrough();
  const request = api
    .inject({
      method: "POST",
      url: "/api/v1/tools/calculator.add/execute",
      headers: { "content-type": "application/json" },
      payload: body,
    })
    .then((response) => response);

  await authenticated.promise;
  await new Promise((resolve) => setImmediate(resolve));
  account.permissions.push(...grants);
  body.end(JSON.stringify({ input }));
  const response = await request;
  assert.equal(response.statusCode, 403);
});

test("resource policy sees only effective agent grants and must explicitly allow access", async (t) => {
  let executions = 0;
  let effective;
  const shell = createShellKit({
    policy: ({ agentId, principal }) => {
      if (!agentId) return principal.permissions.includes("records.all");
      effective = principal.permissions;
      // No decision for a restricted profile must deny the proposed call.
    },
  });

  shell.registerTool({
    ...calculator.tools[0],
    handler: () => {
      executions++;
      return { result: 5 };
    },
  });

  shell.registerAdapter(
    mockAI([{ type: "tool", tool: "calculator.add", input }]),
  );

  shell.registerAgent({
    id: "assistant",
    name: "Assistant",
    aiProvider: "mock-ai",
    instructions: "Use the calculator",
    allowedTools: ["calculator.add"],
    permissions: grants,
  });

  await shell.start();
  t.after(() => shell.stop());
  const principal = {
    id: "owner",
    permissions: [
      ...grants,
      "agents.invoke",
      "agents.assistant",
      "records.all",
    ],
  };

  await shell.executeTool("calculator.add", input, { principal });
  await assert.rejects(
    shell.invokeAgent("assistant", "add", { principal }),
    denied,
  );

  assert.deepEqual(effective, grants);
  assert.equal(executions, 1);
});
