// Make the mistakes a new developer makes. Each message must name the block and the fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:net";
import { createShellKit } from "@shellkit/core";
import { createApi } from "@shellkit/api";
import { contractVersion, fields } from "@shellkit/contracts";
import { knowledgeSearch } from "@shellkit/examples";
import { httpService } from "@shellkit/http";
import {
  defineAgent,
  defineAIProvider,
  defineKnowledgeProvider,
  defineModule,
  defineTool,
} from "@shellkit/sdk";

const tool = {
  id: "math.double",
  name: "Double",
  description: "Multiply a number by two",
  inputSchema: fields({ value: { type: "number" } }),
  requiredPermissions: ["math.use"],
  sideEffect: "read-only",
  handler: ({ value }) => value * 2,
};

const module = { id: "demo", name: "Demo", version: "0.1.0" };

const agent = {
  id: "helper",
  name: "Helper",
  instructions: "Use the doubling tool.",
  aiProvider: "local",
  allowedTools: ["math.double"],
  permissions: ["tools.execute", "math.use"],
};

const caller = {
  id: "dev",
  permissions: ["tools.execute", "math.use", "agents.invoke", "agents.helper"],
};

/**
 * Start a host with one tool and one profile.
 * @param {import("node:test").TestContext} t - Cleanup owner.
 * @param {object} [parts] - Tool, agent, generate and setting overrides.
 */
async function host(t, { handler, permissions, generate, settings } = {}) {
  const shell = createShellKit(settings);
  shell.registerTool({ ...tool, handler: handler ?? tool.handler });
  shell.registerAdapter(
    defineAIProvider({
      id: "local",
      generate:
        generate ??
        (() => ({ type: "tool", tool: tool.id, input: { value: 1 } })),
    }),
  );

  shell.registerAgent({
    ...agent,
    permissions: permissions ?? agent.permissions,
  });

  await shell.start();
  t.after(() => shell.stop());
  return shell;
}

test("definition helpers name the block and the field to fix", () => {
  const schedule = {
    id: "job",
    intervalMs: 1,
    principal: caller,
    handler: "run",
  };

  for (const [define, message] of [
    [
      () => defineTool({ ...tool, handler: "x" }),
      /^tool math.double: handler must be a function$/,
    ],
    [
      () => defineTool({ ...tool, id: "Math Double" }),
      /^tool Math Double: \/id .*use a dotted ID, such as math.double/,
    ],
    [
      () => defineTool({ ...tool, sideEffect: "internal-write", retries: 1 }),
      /^tool math.double: retries could repeat a write/,
    ],
    [
      () => defineTool({ ...tool, inputSchema: { value: "number" } }),
      /^tool math.double: inputSchema: .*"value"/,
    ],
    [
      () => defineTool({ ...tool, outputSchema: { type: "strin" } }),
      /^tool math.double: outputSchema: /,
    ],
    [
      () => defineModule({ ...module, version: "1" }),
      /^module demo: \/version .*such as 0.1.0/,
    ],
    [
      () => defineModule({ ...module, tools: [{ ...tool, handler: 1 }] }),
      /^module demo: tool math.double: handler must be a function$/,
    ],
    [
      () => defineModule({ ...module, schedules: [schedule] }),
      /^module demo: schedule job: handler must be a function$/,
    ],
    [
      () => defineModule({ ...module, setup: {} }),
      /^module demo: setup must be a function$/,
    ],
    [() => defineAgent({ ...agent, tools: [] }), /^agent helper: .*\(tools\)$/],
    [
      () => defineAIProvider({ id: "local", complete() {} }),
      /^AI provider local: generate must be a function$/,
    ],
    [
      () => defineKnowledgeProvider({ id: "handbook" }),
      /^knowledge provider handbook: search must be a function$/,
    ],
    [() => defineAIProvider(undefined), /^AI provider: must be object$/],
  ])
    assert.throws(define, { code: "INVALID_CONFIGURATION", message });
});

test("a misspelled host setting cannot silently disable a policy", () => {
  for (const [settings, message] of [
    [{ polcy: () => false }, /^unknown createShellKit setting polcy\. Use /],
    [{ modules: {} }, /belong inside configuration$/],
    [{ policy: true }, /^policy must be a function$/],
    [{ clock: { now: Date.now } }, /^clock.every must be a function$/],
    [{ storage: { get() {}, set() {} } }, /^storage.delete must be/],
    [{ configuration: { retentoin: 5 } }, /^configuration: .*\(retentoin\)$/],
    [{ configuration: { timezone: "Mars" } }, /unknown timezone/],
    [null, /must be an object$/],
  ])
    assert.throws(() => createShellKit(settings), {
      code: "INVALID_CONFIGURATION",
      message,
    });
});

test("HTTP settings explain each rejected value without printing a login", () => {
  const schema = fields({});
  const valid = {
    baseURL: "https://api.example.com",
    endpoints: { list: { method: "GET", path: "/orders", schema } },
  };

  assert.ok(httpService(valid));
  for (const [change, message] of [
    [{ baseURL: "api.example.com" }, /^baseURL must be a complete URL/],
    [{ baseURL: "http://api.example.com" }, /^baseURL must use https/],
    [{ baseURL: "https://api.example.com/v1" }, /Put paths in endpoints$/],
    [{ baseURL: "https://10.0.0.1" }, /private address/],
    [{ timeoutMs: 0 }, /^timeoutMs must be/],
    [{ endpoints: undefined }, /^endpoints must map names/],
    [
      { endpoints: { list: { method: "PUT", path: "/", schema } } },
      /^endpoint list: method must be GET or POST$/,
    ],
    [
      { endpoints: { list: { method: "GET", path: "/a?b=1", schema } } },
      /^endpoint list: path must start with/,
    ],
  ])
    assert.throws(() => httpService({ ...valid, ...change }), {
      code: "INVALID_CONFIGURATION",
      message,
    });

  assert.throws(
    () => httpService({ ...valid, baseURL: "https://me:hunter2@example.com" }),
    (error) => !String(error.message).includes("hunter2"),
  );
});

test("a denied call names the missing grant and who needs it", async (t) => {
  const shell = await host(t, { permissions: ["tools.execute"] });
  /** Create call options with only these permissions. */
  const as = (permissions) => ({ principal: { id: "dev", permissions } });
  /** Describe the expected refusal. */
  const denied = (message) => ({ code: "PERMISSION_DENIED", message });
  await assert.rejects(
    shell.executeTool(tool.id, { value: 1 }, as(["tools.execute"])),
    denied("the caller needs permission math.use"),
  );

  await assert.rejects(
    shell.invokeAgent("helper", "Double", as(["agents.invoke"])),
    denied("the caller needs permission agents.helper"),
  );

  // The caller has math.use, but the profile does not.
  await assert.rejects(
    shell.invokeAgent("helper", "Double", { principal: caller }),
    denied(
      "permission math.use must be granted to both the caller and agent helper",
    ),
  );

  await assert.rejects(
    shell.executeTool(tool.id, { value: 1 }),
    denied(/^pass the verified caller/),
  );

  const guarded = await host(t, { settings: { policy: () => false } });
  await assert.rejects(
    guarded.executeTool(tool.id, { value: 1 }, { principal: caller }),
    denied("the host policy did not return true for math.double"),
  );
});

test("lifecycle mistakes describe the next step", async () => {
  const shell = createShellKit();
  const options = { principal: caller };
  const early = { code: "NOT_RUNNING", message: /await shell.start\(\)/ };
  await assert.rejects(shell.executeTool(tool.id, {}, options), early);
  await assert.rejects(shell.invokeAgent("helper", "hi", options), early);
  await assert.rejects(
    shell.dispatch({ type: "order.created", data: {} }, options),
    early,
  );

  await shell.start();
  assert.throws(() => shell.registerTool(tool), {
    code: "REGISTRATION_CLOSED",
    message: /Register and validate blocks before start/,
  });

  await shell.stop();
  await assert.rejects(shell.start(), {
    code: "INVALID_STATE",
    message: /create a new one$/,
  });
});

test("trusted code can read the original failure while clients see only a code", async (t) => {
  const original = Error("private database host");

  /** Fail with the original error. */
  const fail = () => {
    throw original;
  };

  const options = { principal: caller };
  const broken = await host(t, { handler: fail });
  const failure = {
    code: "EXECUTION_FAILED",
    message: "tool math.double threw an error. See cause",
    cause: original,
  };

  await assert.rejects(
    broken.executeTool(tool.id, { value: 1 }, options),
    failure,
  );

  await assert.rejects(
    broken.invokeAgent("helper", "Double", options),
    failure,
  );

  const provider = await host(t, { generate: fail });
  await assert.rejects(provider.invokeAgent("helper", "Double", options), {
    code: "PROVIDER_ERROR",
    cause: original,
  });

  const confused = await host(t, { generate: () => "Twelve" });
  await assert.rejects(confused.invokeAgent("helper", "Double", options), {
    code: "PROVIDER_ERROR",
    message: /^AI provider local reply: /,
  });

  const api = await createApi(broken, { authenticate: () => caller });
  t.after(() => api.close());
  const response = await api.inject({
    method: "POST",
    url: "/api/v1/tools/math.double/execute",
    payload: { input: { value: 1 } },
  });

  assert.deepEqual(response.json().error, { code: "INTERNAL_ERROR" });
  assert.doesNotMatch(response.body, /private/);
  const auditor = { id: "auditor", permissions: ["executions.read"] };
  assert.doesNotMatch(JSON.stringify(broken.history(auditor)), /private/);
  // The cause is hidden from ordinary serialization, but a logger can still print it.
  await assert.rejects(
    broken.executeTool(tool.id, { value: 1 }, options),
    (error) => !JSON.stringify(error).includes("private"),
  );
});

test("connection and search failures keep their cause for trusted code", async (t) => {
  // Reserve a free port, then close it so the connection is refused.
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  const http = httpService({
    baseURL: "http://127.0.0.1:" + port,
    allowPrivate: true,
    endpoints: { list: { method: "GET", path: "/", schema: fields({}) } },
  });

  await assert.rejects(http.request("list", {}), (error) => {
    assert.equal(error.code, "PROVIDER_ERROR");
    assert.equal(error.message, "request to endpoint list failed. See cause");
    assert.equal(error.cause.code, "ECONNREFUSED");
    return true;
  });

  const original = Error("index is offline");
  const shell = createShellKit();
  shell.registerTool(knowledgeSearch);
  shell.registerAdapter(
    defineKnowledgeProvider({
      id: "handbook",
      search() {
        throw original;
      },
    }),
  );

  await shell.start();
  t.after(() => shell.stop());
  const principal = {
    id: "reader",
    permissions: ["tools.execute", "knowledge.search", "knowledge.public.read"],
  };

  await assert.rejects(
    shell.executeTool(
      "knowledge.search",
      { query: "hours", collection: "public" },
      { principal },
    ),
    { code: "PROVIDER_ERROR", cause: original },
  );
});

test("an AI provider keeps its own state and closes with the host", async () => {
  const service = {
    id: "stateful",
    replies: 0,
    closed: false,
    generate() {
      return { type: "final", text: "reply " + ++this.replies };
    },

    dispose() {
      this.closed = true;
    },
  };

  const adapter = defineAIProvider(service);
  assert.equal(adapter.capability, "ai.stateful");
  const shell = createShellKit();
  shell.registerAdapter(adapter);
  shell.registerAgent({ ...agent, aiProvider: "stateful", allowedTools: [] });
  await shell.start();
  const reply = await shell.invokeAgent("helper", "hi", { principal: caller });
  assert.equal(reply.text, "reply 1");
  await shell.stop();
  assert.equal(service.closed, true);
});

test("every package shares the version of the extension contract", () => {
  /** Read a JSON file. */
  const read = (path) => JSON.parse(readFileSync(path, "utf8"));
  assert.equal(read("package.json").version, contractVersion);
  for (const name of readdirSync("packages")) {
    const {
      version,
      description,
      license,
      repository,
      dependencies = {},
    } = read("packages/" + name + "/package.json");

    assert.equal(version, contractVersion, name);
    assert.ok(description, name + " needs a description");
    assert.equal(license, "MIT");
    assert.equal(repository.directory, "packages/" + name);
    for (const [dependency, range] of Object.entries(dependencies))
      if (dependency.startsWith("@shellkit/"))
        assert.equal(range, contractVersion, name + " -> " + dependency);
  }
});
