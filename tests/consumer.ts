// Compile and run a strict client using only the seven public package entry points.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createShellKit } from "@shellkit/core";
import {
  defineAIProvider,
  defineTool,
  defineKnowledgeProvider,
} from "@shellkit/sdk";
import { fields, type Principal, type AI } from "@shellkit/contracts";
import { calculator, knowledgeSearch } from "@shellkit/examples";
import { mockAI } from "@shellkit/testing";
import { httpService } from "@shellkit/http";
import { bearer, createApi } from "@shellkit/api";

const shell = createShellKit({
  configuration: { requireIndependentReviewer: true },
});

const principal: Principal = {
  id: "dev",
  permissions: ["tools.execute", "example.read"],
};

const service: AI = mockAI().service;
shell.registerAdapter({ id: "local", capability: "ai.local", service });

shell.registerAdapter(
  defineAIProvider({
    id: "echo",
    generate: ({ messages }) => ({
      type: "final",
      text: messages.at(-1)?.text ?? "",
    }),
  }),
);

shell.registerModule(calculator);
shell.registerTool(knowledgeSearch);

shell.registerAdapter(
  defineKnowledgeProvider({
    id: "handbook",
    search({ collection, query, limit }, { principal }) {
      return [
        { sourceId: "fixture", title: principal.id, collection, text: query },
      ].slice(0, limit);
    },
  }),
);

shell.registerTool(
  defineTool({
    id: "example.read",
    name: "Read",
    description: "Show caller",
    sideEffect: "read-only",
    inputSchema: fields({}),
    requiredPermissions: ["example.read"],
    handler: (_, ctx) => ctx.principal.id,
  }),
);

await shell.start();
const direct = await shell.executeTool("example.read", {}, { principal });
assert.equal(direct.output, principal.id);

// Use an ephemeral port so parallel builds can run on the same machine.
const token = randomUUID();

const app = await createApi(shell, {
  authenticate: bearer(new Map([[token, principal]])),
});

try {
  const baseURL = await app.listen({ host: "127.0.0.1", port: 0 });
  const health = await fetch(baseURL + "/api/v1/health", {
    signal: AbortSignal.timeout(5000),
  });

  assert.equal(health.status, 401);
  const client = httpService({
    baseURL,
    allowPrivate: true,
    token,
    endpoints: {
      identity: {
        method: "POST",
        path: "/api/v1/tools/example.read/execute",
        schema: fields({ input: fields({}) }),
      },
    },
  });

  const response = await client.request("identity", { input: {} });
  assert.ok(response && typeof response === "object" && "data" in response);
  assert.ok(
    response.data &&
      typeof response.data === "object" &&
      "output" in response.data,
  );

  assert.equal(response.data.output, direct.output);
} finally {
  await app.close();
}

assert.equal(shell.health().state, "stopped");
