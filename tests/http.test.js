// Offline integration tests bind exclusively to loopback.
import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { httpService } from "@shellkit/http";
import { fields } from "@shellkit/contracts";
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
  for (const id of ["redirect", "echo"])
    await assert.rejects(service.request(id, {}), { code: "PROVIDER_ERROR" });
});
