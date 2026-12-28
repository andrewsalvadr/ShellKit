// Use Fastify injection to test the actual routes without opening a network port.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createShellKit } from "@shellkit/core";
import { createApi, bearer } from "@shellkit/api";
import { mockAI } from "@shellkit/testing";
import { calculator, reporting } from "@shellkit/examples";

test("API authentication, schemas, execution, review and redaction", async (t) => {
  const shell = createShellKit();
  shell.registerModule(calculator);
  shell.registerModule(reporting);
  shell.registerAdapter({
    id: "records",
    capability: "records.read",
    service: { list: () => [] },
  });

  shell.registerTool({
    ...calculator.tools[0],
    id: "demo.fail",
    handler() {
      throw Error("secret-private");
    },
  });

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
  const token = randomUUID(),
    guest = randomUUID();
  const principal = {
    id: "tester",
    permissions: [
      "registry.read",
      "tools.execute",
      "calculator.execute",
      "agents.invoke",
      "agents.demo",
      "reporting.notify",
      "reporting.read",
      "events.publish",
      "events.report.requested",
      "executions.read",
      "approvals.resolve",
    ],
  };

  const app = await createApi(shell, {
    authenticate: bearer(
      new Map([
        [token, principal],
        [guest, { id: "guest", permissions: [] }],
      ]),
    ),
  });

  t.after(() => app.close());

  /** Send one request and return its status and data. */
  const call = async (path, payload = undefined, key = token) =>
    app.inject({
      method: payload ? "POST" : "GET",
      url: "/api/v1/" + path,
      headers: { authorization: "Bearer " + key },
      payload,
    });

  assert.equal(Object.keys(app.swagger().paths).length, 11);
  assert.equal((await call("health", undefined, "")).statusCode, 401);
  assert.equal((await call("tools", undefined, guest)).statusCode, 403);
  for (const path of ["modules", "agents", "tools", "health"])
    assert.equal((await call(path)).statusCode, 200);
  const path = "tools/calculator.add/execute",
    input = { a: 1, b: 3 };
  assert.equal((await call(path, { input, principal })).statusCode, 400);
  assert.equal((await call(path, { input: { a: 1 } })).statusCode, 400);
  assert.equal((await call(path, { input }, guest)).statusCode, 403);
  assert.equal((await call("tools/none/execute", { input })).statusCode, 404);
  const result = (await call(path, { input })).json();
  assert.equal(result.data.output.result, 4);
  assert.equal(
    (await call("executions/" + result.data.executionId)).json().data
      .correlationId,
    result.correlationId,
  );

  assert.equal((await call("executions?limit=1")).json().data.length, 1);
  const error = await call("tools/demo.fail/execute", { input });
  assert.equal(error.statusCode, 500);
  assert.doesNotMatch(error.body, /secret|stack/);
  assert.equal(
    (await call("agents/demo/chat", { message: "test" })).json().data.text,
    "Hello from mock AI",
  );

  const event = { id: "one", type: "report.requested", data: {} };
  assert.equal((await call("events", event, guest)).statusCode, 403);
  const dispatched = (await call("events", event)).json().data;
  assert.equal(dispatched.status, "succeeded");
  const handlerRecord = (
    await call("executions/" + dispatched.outcomes[0].executionId)
  ).json().data;

  assert.equal(handlerRecord.eventId, event.id);
  assert.equal(handlerRecord.parentExecutionId, dispatched.executionId);
  assert.equal(handlerRecord.correlationId, dispatched.correlationId);
  const notify = "tools/reporting.notify/execute";
  const { approvalId } = (await call(notify, { input: {} })).json().data;
  assert.equal((await call("approvals")).json().data[0].id, approvalId);
  const resolve = "approvals/" + approvalId + "/resolve";
  assert.equal(
    (await call(resolve, { decision: "approve" }, guest)).statusCode,
    403,
  );

  assert.equal(
    (await call(resolve, { decision: "approve" })).json().data.status,
    "approved",
  );

  assert.equal(
    (await call(notify, { input: {}, approvalId })).json().data.status,
    "succeeded",
  );
});

/**
 * Start an API whose only valid credential is "Bearer valid".
 * @param {import("node:test").TestContext} t - Cleanup owner.
 * @param {object} [settings] - API settings under test.
 * @param {object[]} [tools] - Operations to register.
 */
async function secured(t, settings = {}, tools = []) {
  const shell = createShellKit();
  for (const tool of tools) shell.registerTool(tool);
  await shell.start();
  t.after(() => shell.stop());
  const principal = {
    id: "caller",
    permissions: ["tools.execute", "calculator.execute"],
  };

  const app = await createApi(shell, {
    authenticate: bearer(new Map([["valid", principal]])),
    ...settings,
  });

  t.after(() => app.close());
  return app;
}

const valid = { authorization: "Bearer valid" };

test("failed logins and unknown routes consume the request limit", async (t) => {
  const app = await secured(t, { requestsPerMinute: 2 });
  for (const [remoteAddress, request, status] of [
    ["10.0.0.1", { url: "/api/v1/health" }, 401],
    ["10.0.0.2", { url: "/unknown", headers: valid }, 404],
  ]) {
    /** Send a request from the current address. */
    const send = () => app.inject({ ...request, remoteAddress });
    assert.equal((await send()).statusCode, status);
    assert.equal((await send()).statusCode, status);
    const limited = await send();
    assert.equal(limited.statusCode, 429);
    assert.equal(limited.json().error.code, "RATE_LIMIT");
    assert.ok(limited.headers["retry-after"]);
  }

  // A blocked address stays blocked with a valid credential. Others are unaffected.
  for (const [remoteAddress, status] of [
    ["10.0.0.1", 429],
    ["10.0.0.3", 200],
  ]) {
    const { statusCode } = await app.inject({
      url: "/api/v1/health",
      headers: valid,
      remoteAddress,
    });

    assert.equal(statusCode, status);
  }
});

test("invalid request limits fail instead of falling back to a plugin default", async () => {
  for (const requestsPerMinute of [0, -1, 1.5, NaN, Infinity, "60"])
    await assert.rejects(
      createApi(createShellKit(), {
        authenticate: () => undefined,
        requestsPerMinute,
      }),
      { code: "INVALID_CONFIGURATION" },
    );
});

test("router rejections use the standard envelope and every valid ID is reachable", async (t) => {
  const id = "calculator." + "a".repeat(117);
  assert.equal(id.length, 128);
  const app = await secured(t, {}, [{ ...calculator.tools[0], id }]);

  /** Run a tool over REST. */
  const send = (toolId) =>
    app.inject({
      method: "POST",
      url: "/api/v1/tools/" + toolId + "/execute",
      headers: valid,
      payload: { input: { a: 1, b: 2 } },
    });

  assert.equal((await send(id)).json().data.output.result, 3);
  for (const invalid of ["%zz", id + "a"]) {
    const response = await send(invalid);
    assert.equal(response.statusCode, 400);
    const { correlationId, ...body } = response.json();
    assert.ok(correlationId);
    assert.deepEqual(body, { error: { code: "INVALID_INPUT" } });
  }
});
