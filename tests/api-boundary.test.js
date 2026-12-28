// Test the REST boundary against hostile clients, dropped connections, shutdown and failing upstreams.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request as httpRequest } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { createShellKit } from "@shellkit/core";
import { createApi, bearer } from "@shellkit/api";
import { fields } from "@shellkit/contracts";
import { httpService } from "@shellkit/http";
import { mockAI } from "@shellkit/testing";

const principal = {
  id: "operator",
  permissions: [
    "registry.read",
    "tools.execute",
    "demo.use",
    "agents.invoke",
    "agents.helper",
    "events.publish",
    "events.demo.event",
    "executions.read",
    "approvals.resolve",
  ],
};

const tool = {
  id: "demo.read",
  name: "Read",
  description: "Return a fixture value",
  inputSchema: fields({}),
  requiredPermissions: ["demo.use"],
  sideEffect: "read-only",
  handler: () => ({ ok: true }),
};

const agent = {
  id: "helper",
  name: "Helper",
  instructions: "Use approved tools.",
  aiProvider: "mock-ai",
  allowedTools: [tool.id],
  permissions: ["tools.execute", "demo.use"],
};

/**
 * Start a runtime and its API, closing both even when an assertion fails.
 * @param {import("node:test").TestContext} t - Cleanup owner.
 * @param {(shell:ReturnType<typeof createShellKit>)=>void} register - Components under test.
 * @param {object} [settings] - API settings.
 */
async function host(t, register, settings = {}) {
  const shell = createShellKit();
  register(shell);
  await shell.start();
  const api = await createApi(shell, {
    authenticate: () => principal,
    ...settings,
  });

  t.after(() => api.close());

  /** Send JSON when a body is present. */
  const call = (path, payload) =>
    api.inject({
      method: payload ? "POST" : "GET",
      url: "/api/v1/" + path,
      payload,
    });

  return { shell, api, call };
}

/**
 * Send a real request that the test can drop before the reply arrives.
 * @param {string} baseURL - Loopback server.
 * @param {string} path - Route below /api/v1.
 * @param {object} body - JSON payload.
 */
function openRequest(baseURL, path, body) {
  const request = httpRequest(baseURL + "/api/v1/" + path, {
    method: "POST",
    agent: false,
    headers: { "content-type": "application/json" },
  });

  // Destroying the request reports a socket error that this test expects.
  request.on("error", () => {});
  request.end(JSON.stringify(body));
  return request;
}

test("unsafe or mistyped API settings fail before the server exists", async () => {
  for (const settings of [
    { authenticate: undefined },
    { origins: ["*"] },
    { origins: ["null"] },
    { origins: ["https://app.example.org/"] },
    { origins: ["file://local"] },
    { origins: "https://app.example.org" },
    { trustedProxies: true },
    { trustedProxies: ["proxy.example.org"] },
    { trustedProxies: ["0.0.0.0/0"] },
    { trustedProxies: ["::/0"] },
    { trustedProxies: ["10.0.0.0/33"] },
    { trustedProxies: ["10.0.0.0/8/8"] },
  ])
    await assert.rejects(
      createApi(createShellKit(), {
        authenticate: () => principal,
        ...settings,
      }),
      { code: "INVALID_CONFIGURATION" },
      JSON.stringify(settings),
    );
});

test("clients behind a trusted proxy have separate limits and others cannot forge an address", async (t) => {
  const { api } = await host(t, () => {}, {
    requestsPerMinute: 1,
    trustedProxies: ["10.0.0.0/8"],
  });

  /** Send a request from a chosen address, with an optional proxy header. */
  const send = async (remoteAddress, forwarded) =>
    (
      await api.inject({
        url: "/api/v1/health",
        remoteAddress,
        headers: { "x-forwarded-for": forwarded },
      })
    ).statusCode;

  assert.equal(await send("10.0.0.1", "203.0.113.1"), 200);
  assert.equal(await send("10.0.0.1", "203.0.113.2"), 200);
  assert.equal(await send("10.0.0.1", "203.0.113.1"), 429);
  // The proxy appends the real address. An earlier forged entry is ignored.
  assert.equal(await send("10.0.0.1", "192.0.2.9, 203.0.113.1"), 429);
  // A direct client is limited by its own address, whatever it claims.
  assert.equal(await send("198.51.100.7", "203.0.113.3"), 200);
  assert.equal(await send("198.51.100.7", "203.0.113.4"), 429);
});

test("only listed browser origins receive cross-origin access", async (t) => {
  const { api } = await host(t, () => {}, {
    origins: ["https://app.example.org"],
  });

  /** Ask permission the way a browser does before a cross-site request. */
  const preflight = (origin) =>
    api.inject({
      method: "OPTIONS",
      url: "/api/v1/health",
      headers: { origin, "access-control-request-method": "GET" },
    });

  const header = "access-control-allow-origin";
  assert.equal(
    (await preflight("https://app.example.org")).headers[header],
    "https://app.example.org",
  );

  for (const origin of ["https://other.example.org", "null"])
    assert.equal((await preflight(origin)).headers[header], undefined);
});

test("bearer schemes ignore case while tokens stay exact", () => {
  const lookup = bearer(new Map([["Secret", principal]]));
  assert.equal(lookup("bearer Secret"), principal);
  for (const header of [
    undefined,
    "",
    "Bearer",
    "Bearer ",
    "Bearer secret",
    "Bearer Secret extra",
    "Basic Secret",
  ])
    assert.equal(lookup(header), undefined);
});

test("a failing authenticator denies access without exposing its error", async (t) => {
  let result = () => {
    throw Error("private directory address");
  };

  const { call } = await host(t, () => {}, { authenticate: () => result() });
  const failed = await call("health");
  assert.equal(failed.statusCode, 500);
  assert.deepEqual(failed.json().error, { code: "INTERNAL_ERROR" });
  for (const [value, status] of [
    [undefined, 401],
    [{ ...principal, role: "admin" }, 403],
  ]) {
    result = () => value;
    assert.equal((await call("health")).statusCode, status);
  }
});

test("malformed input is rejected before it reaches the runtime", async (t) => {
  const { shell, api } = await host(t, (shell) => shell.registerTool(tool));
  const execute = "/api/v1/tools/demo.read/execute";
  const json = "application/json";
  for (const [url, payload, type, status, code] of [
    [execute, "{", json, 400, "INVALID_INPUT"],
    [execute, "", json, 400, "INVALID_INPUT"],
    [execute, "[]", json, 400, "INVALID_INPUT"],
    [
      execute,
      '{"input":{},"__proto__":{"principal":1}}',
      json,
      400,
      "INVALID_INPUT",
    ],
    [execute, '{"input":{},"permissions":["*"]}', json, 400, "INVALID_INPUT"],
    [execute, "<input/>", "application/xml", 415, "UNSUPPORTED_MEDIA"],
    [
      execute,
      JSON.stringify({ input: "a".repeat(65536) }),
      json,
      413,
      "TOO_LARGE",
    ],
  ]) {
    const response = await api.inject({
      method: "POST",
      url,
      payload,
      headers: { "content-type": type },
    });

    assert.equal(response.statusCode, status, payload.slice(0, 50));
    assert.equal(response.json().error.code, code);
  }

  for (const query of ["limit=0", "limit=101", "limit=1&limit=2", "offset=-1"])
    assert.equal(
      (await api.inject("/api/v1/executions?" + query)).statusCode,
      400,
      query,
    );

  assert.deepEqual(shell.history(principal), []);
});

test("responses and OpenAPI describe every field returned by the runtime", async (t) => {
  const { shell, api, call } = await host(t, (shell) => {
    shell.registerTool(tool);
    shell.registerTool({ ...tool, id: "demo.write", approval: true });
    shell.registerAgent(agent);
    shell.registerAdapter(
      mockAI(({ results }) =>
        results.length
          ? { type: "final", text: "done" }
          : { type: "tool", tool: tool.id, input: {} },
      ),
    );

    shell.registerModule({
      id: "demo",
      name: "Demo",
      version: "0.1.0",
      events: [{ type: "demo.event", schema: fields({}) }],
      eventHandlers: [
        {
          id: "review",
          type: "demo.event",
          handler: (_event, ctx) => ctx.executeTool("demo.write", {}),
        },
        {
          id: "broken",
          type: "demo.event",
          handler() {
            throw Error("private");
          },
        },
      ],
    });
  });

  const direct = (await call("tools/demo.read/execute", { input: {} })).json();
  assert.deepEqual(direct.data.output, { ok: true });
  assert.equal(direct.data.correlationId, direct.correlationId);
  const chat = (await call("agents/helper/chat", { message: "go" })).json();
  assert.equal(chat.data.text, "done");
  assert.equal(chat.data.toolCalls, 1);
  const event = (
    await call("events", { id: "one", type: "demo.event", data: {} })
  ).json().data;

  assert.equal(event.eventId, "one");
  const [review, broken] = event.outcomes;
  assert.equal(broken.error, "EXECUTION_FAILED");
  const resolved = (
    await call("approvals/" + review.approvalId + "/resolve", {
      decision: "approve",
    })
  ).json().data;

  // Serialization would silently drop a field missing from the schema.
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const [approval] = plain(shell.listApprovals(principal));
  assert.deepEqual(resolved, approval);
  assert.deepEqual((await call("approvals")).json().data, [approval]);
  const history = plain(shell.history(principal));
  assert.deepEqual((await call("executions")).json().data, history);
  assert.deepEqual(
    (await call("executions/" + history[0].executionId)).json().data,
    history[0],
  );

  for (const [path, methods] of Object.entries(api.swagger().paths))
    for (const { summary, responses } of Object.values(methods)) {
      const { schema } = responses[200].content["application/json"];
      assert.ok(summary, path);
      assert.ok(schema.properties.data.type, path + " has untyped data");
    }
});

test("a dropped chat connection cancels the turn and its provider", async (t) => {
  const entered = Promise.withResolvers(),
    aborted = Promise.withResolvers();
  const { shell, api } = await host(t, (shell) => {
    shell.registerTool(tool);
    shell.registerAgent(agent);
    shell.registerAdapter(
      mockAI(({ signal }) => {
        entered.resolve();
        return new Promise((_, reject) =>
          signal.addEventListener("abort", () => {
            aborted.resolve();
            reject(signal.reason);
          }),
        );
      }),
    );
  });

  const baseURL = await api.listen({ host: "127.0.0.1", port: 0 });
  const request = openRequest(baseURL, "agents/helper/chat", {
    message: "wait",
  });

  await entered.promise;
  request.destroy();
  await aborted.promise;
  await api.close();
  assert.equal(shell.history(principal)[0].status, "cancelled");
});

test("a dropped connection does not interrupt a direct tool", async (t) => {
  const entered = Promise.withResolvers(),
    dropped = Promise.withResolvers();
  let signal;
  const { shell, api } = await host(t, (shell) =>
    shell.registerTool({
      ...tool,
      async handler(_input, context) {
        signal = context.signal;
        entered.resolve();
        await dropped.promise;
        return { ok: true };
      },
    }),
  );

  const baseURL = await api.listen({ host: "127.0.0.1", port: 0 });
  const connection = once(api.server, "connection");
  const request = openRequest(baseURL, "tools/demo.read/execute", {
    input: {},
  });

  const [socket] = await connection;
  await entered.promise;
  const closed = once(socket, "close");
  request.destroy();
  await closed;
  assert.equal(signal.aborted, false);
  dropped.resolve();
  await api.close();
  assert.equal(shell.history(principal)[0].status, "succeeded");
});

test("shutdown finishes admitted work and refuses requests that arrive late", async (t) => {
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  let calls = 0;
  const { shell, api } = await host(t, (shell) =>
    shell.registerTool({
      ...tool,
      async handler() {
        calls++;
        entered.resolve();
        await release.promise;
        return { ok: true };
      },
    }),
  );

  const baseURL = await api.listen({ host: "127.0.0.1", port: 0 });

  /** Send only the start of a body so the server is still reading it. */
  const start = async () => {
    const received = once(api.server, "request");
    const request = httpRequest(baseURL + "/api/v1/tools/demo.read/execute", {
      method: "POST",
      agent: false,
      headers: { "content-type": "application/json" },
    });

    request.write('{"input"');
    await received;
    return request;
  };

  /** Complete the body and read the JSON reply. */
  const finish = async (request) => {
    const replied = once(request, "response");
    request.end(":{}}");
    const [response] = await replied;
    const chunks = await response.toArray();
    return [response.statusCode, JSON.parse(Buffer.concat(chunks).toString())];
  };

  const late = await start();
  const active = finish(await start());
  await entered.promise;
  const closing = api.close();
  while (shell.health().state !== "stopping")
    await new Promise((resolve) => setImmediate(resolve));
  const [refusedStatus, refused] = await finish(late);
  assert.equal(refusedStatus, 503);
  assert.deepEqual(refused.error, { code: "NOT_RUNNING" });
  release.resolve();
  const [status, completed] = await active;
  assert.equal(status, 200);
  assert.deepEqual(completed.data.output, { ok: true });
  await closing;
  assert.equal(shell.health().state, "stopped");
  assert.equal(calls, 1);
});

test("closing the API reports a cleanup failure from the runtime", async () => {
  const shell = createShellKit();
  const failure = Error("release failed");
  shell.registerAdapter({
    id: "service",
    capability: "demo.service",
    service: {},
    dispose() {
      throw failure;
    },
  });

  await shell.start();
  const api = await createApi(shell, { authenticate: () => principal });
  assert.equal(api.server.requestTimeout, 30000);
  await assert.rejects(api.close(), (error) => {
    assert.deepEqual(error.errors, [failure]);
    return true;
  });
});

test("company API failures keep their category and never expose the credential", async (t) => {
  const token = randomUUID();
  const company = createServer((req, res) => {
    const kind = req.url.slice(1);
    if (kind === "stalled") return res.write("{");
    res.statusCode = { refused: 403, outage: 503 }[kind] ?? 200;
    res.end(
      JSON.stringify({
        [kind === "echo" ? "note" : "authorization"]:
          "Company saw " + req.headers.authorization,
        total: 5,
      }),
    );
  });

  company.listen(0, "127.0.0.1");
  await once(company, "listening");
  t.after(() => {
    company.closeAllConnections();
    company.close();
  });

  const kinds = {
    works: [200],
    refused: [502, "PROVIDER_REJECTED"],
    outage: [502, "PROVIDER_ERROR"],
    echo: [502, "INVALID_OUTPUT"],
    stalled: [504, "EXECUTION_TIMEOUT"],
  };

  const service = httpService({
    baseURL: "http://127.0.0.1:" + company.address().port,
    allowPrivate: true,
    token,
    timeoutMs: 250,
    endpoints: Object.fromEntries(
      Object.keys(kinds).map((id) => [
        id,
        { method: "GET", path: "/" + id, schema: fields({}) },
      ]),
    ),
  });

  const prompts = [];
  const { call } = await host(t, (shell) => {
    for (const kind of Object.keys(kinds))
      shell.registerTool({
        ...tool,
        id: "company." + kind,
        handler: (input, { signal }) => service.request(kind, input, signal),
      });

    shell.registerAgent({ ...agent, allowedTools: ["company.works"] });
    shell.registerAdapter(
      mockAI(({ signal: _signal, ...prompt }) => {
        prompts.push(prompt);
        return prompt.results.length
          ? { type: "final", text: String(prompt.results[0].output.total) }
          : { type: "tool", tool: "company.works", input: {} };
      }),
    );
  });

  const bodies = [];
  for (const [kind, [status, code]] of Object.entries(kinds)) {
    const response = await call("tools/company." + kind + "/execute", {
      input: {},
    });

    assert.equal(response.statusCode, status, kind);
    assert.equal(response.json().error?.code, code);
    bodies.push(response.body);
  }

  const chat = await call("agents/helper/chat", { message: "Total?" });
  assert.equal(chat.json().data.text, "5");
  bodies.push(chat.body, (await call("executions")).body);
  assert.equal(prompts.length, 2);
  assert.ok(!JSON.stringify([bodies, prompts]).includes(token));
});
