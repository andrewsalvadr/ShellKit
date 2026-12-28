// Offline integration tests bind exclusively to loopback.
import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { httpService } from "@shellkit/http";
import { fields } from "@shellkit/contracts";
import { createShellKit } from "@shellkit/core";

test("reject arbitrary destinations, credentials, special addresses and path overrides", async () => {
  for (const baseURL of [
    "http://example.org",
    "https://127.0.0.1",
    "https://[::1]",
    "https://169.254.169.254",
    "https://user@example.org",
    "https://[::ffff:127.0.0.1]",
    "https://10.0.0.1",
  ])
    assert.throws(() => httpService({ baseURL, endpoints: {} }));

  const baseURL = "https://example.org";
  for (const path of [
    "//other",
    "/../other",
    "/api/./other",
    "/api/../other",
    "/api/%2e%2e/other",
    "/api/..",
    "/api/tool..name",
    "/api//other",
    "https://other",
    "/x?y",
    "/\\other",
  ])
    assert.throws(() =>
      httpService({
        baseURL,
        endpoints: { x: { method: "GET", path, schema: fields({}) } },
      }),
    );

  await assert.rejects(
    httpService({ baseURL, endpoints: {} }).request("https://other", {}),
    { code: "DESTINATION_DENIED" },
  );
});

test("fixed POST, no redirects and no reflected secrets", async (t) => {
  const server = createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "/ok" });
      res.end();
      return;
    }

    res.end(
      JSON.stringify({
        authorization: req.headers.authorization,
        value: req.url === "/echo" ? req.headers.authorization : req.method,
      }),
    );
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const endpoints = Object.fromEntries(
    ["ok", "echo", "redirect"].map((id) => [
      id,
      { method: "POST", path: "/" + id, schema: fields({}) },
    ]),
  );

  const service = httpService({
    baseURL: "http://127.0.0.1:" + server.address().port,
    endpoints,
    allowPrivate: true,
    token: crypto.randomUUID(),
  });

  assert.deepEqual(await service.request("ok", {}), { value: "POST" });
  await assert.rejects(service.request("ok", { url: "https://other" }), {
    code: "INVALID_INPUT",
  });

  await assert.rejects(service.request("redirect", {}), {
    code: "PROVIDER_REJECTED",
  });

  await assert.rejects(service.request("echo", {}), { code: "INVALID_OUTPUT" });
});

/**
 * Expose one POST endpoint per fixture reply and count the requests it receives.
 * @param {import("node:test").TestContext} t - Cleanup owner.
 * @param {Record<string,(res:import("node:http").ServerResponse)=>void>} replies - Endpoint handlers.
 */
async function company(t, replies) {
  const hits = {};
  const server = createServer((req, res) => {
    const id = req.url.slice(1);
    hits[id] = (hits[id] ?? 0) + 1;
    replies[id](res);
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const service = httpService({
    baseURL: "http://127.0.0.1:" + server.address().port,
    allowPrivate: true,
    endpoints: Object.fromEntries(
      Object.keys(replies).map((id) => [
        id,
        { method: "POST", path: "/" + id, schema: fields({}) },
      ]),
    ),
  });

  return { service, hits };
}

/** Build a fixture reply with a fixed status. @param {number} status - HTTP status. */
const reply = (status) => (res) => {
  res.writeHead(status);
  res.end("{}");
};

test("only temporary upstream failures are reported as retryable", async (t) => {
  const statuses = {
    PROVIDER_ERROR: [408, 425, 429, 500, 503],
    PROVIDER_REJECTED: [302, 400, 401, 403, 404, 409, 422],
  };

  const { service } = await company(
    t,
    Object.fromEntries(
      Object.values(statuses)
        .flat()
        .map((status) => ["s" + status, reply(status)]),
    ),
  );

  for (const [code, list] of Object.entries(statuses))
    for (const status of list)
      await assert.rejects(service.request("s" + status, {}), { code });
});

test("a retrying tool repeats an outage but never a permanent refusal", async (t) => {
  const { service, hits } = await company(t, {
    outage: reply(503),
    refused: reply(403),
  });

  const shell = createShellKit();
  for (const id of ["outage", "refused"])
    shell.registerTool({
      id: "company." + id,
      name: "Read",
      description: "Call one fixture endpoint",
      inputSchema: fields({}),
      requiredPermissions: ["company.read"],
      sideEffect: "read-only",
      retries: 2,
      handler: (input, { signal }) => service.request(id, input, signal),
    });

  await shell.start();
  t.after(() => shell.stop());
  const principal = {
    id: "reader",
    permissions: ["tools.execute", "company.read", "executions.read"],
  };

  await assert.rejects(shell.executeTool("company.outage", {}, { principal }), {
    code: "PROVIDER_ERROR",
  });

  await assert.rejects(
    shell.executeTool("company.refused", {}, { principal }),
    { code: "PROVIDER_REJECTED" },
  );

  assert.deepEqual(hits, { outage: 3, refused: 1 });
  assert.equal(shell.history(principal)[0].error, "PROVIDER_REJECTED");
});

test("an accepted request with no body succeeds and an unusable body is not retryable", async (t) => {
  const { service } = await company(t, {
    accepted: (res) => {
      res.writeHead(204);
      res.end();
    },
    html: (res) => res.end("<html>"),
    large: (res) => res.end(JSON.stringify("a".repeat(1024 * 1024))),
  });

  assert.equal(await service.request("accepted", {}), null);
  for (const id of ["html", "large"])
    await assert.rejects(service.request(id, {}), { code: "INVALID_OUTPUT" });
});

test("a public hostname resolving to a private address is a denied destination", async () => {
  const service = httpService({
    baseURL: "https://localhost",
    endpoints: { read: { method: "GET", path: "/", schema: fields({}) } },
  });

  await assert.rejects(service.request("read", {}), {
    code: "DESTINATION_DENIED",
  });
});

test("blank or malformed credentials fail at configuration time", () => {
  for (const token of ["", " ", "two words", "line\nbreak", null, 5])
    assert.throws(
      () =>
        httpService({ baseURL: "https://example.org", endpoints: {}, token }),
      { code: "INVALID_CONFIGURATION" },
    );
});
