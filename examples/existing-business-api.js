// Start an isolated company API, then access it through a registered tool and a mock agent.
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import { defineModule } from "@shellkit/sdk";
import { fields } from "@shellkit/contracts";
import { httpService } from "@shellkit/http";
import { mockAI } from "@shellkit/testing";

const token = randomUUID();
const server = createServer((req, res) => {
  if (
    req.headers.authorization !== "Bearer " + token ||
    req.url !== "/revenue?period=today" ||
    req.method !== "GET"
  ) {
    res.writeHead(403);
    res.end();
    return;
  }
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ cents: 12500, currency: "USD" }));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const shell = createShellKit();
try {
  const address = server.address();
  assert(address && typeof address !== "string");
  const schema = fields({ period: { const: "today" } });
  const service = httpService({
    baseURL: "http://127.0.0.1:" + address.port,
    allowPrivate: true,
    token,
    endpoints: { today: { method: "GET", path: "/revenue", schema } },
  });
  shell.registerAdapter({ id: "company", capability: "revenue.read", service });
  shell.registerModule(
    defineModule({
      id: "finance",
      name: "Company records",
      version: "0.1.0",
      requires: [{ capability: "revenue.read", methods: ["request"] }],
      tools: [
        {
          id: "company.revenue",
          name: "Revenue",
          description: "Read recorded revenue in cents",
          sideEffect: "read-only",
          requiredPermissions: ["revenue.read"],
          inputSchema: schema,
          outputSchema: fields({
            cents: { type: "integer" },
            currency: { const: "USD" },
          }),
          handler: (input, ctx) =>
            ctx.dependencies["revenue.read"].request(
              "today",
              input,
              ctx.signal,
            ),
        },
      ],
    }),
  );
  const input = { period: "today" };
  shell.registerAdapter(
    mockAI(({ results }) =>
      results.length
        ? { type: "final", text: JSON.stringify(results[0].output) }
        : { type: "tool", tool: "company.revenue", input },
    ),
  );
  const permissions = ["tools.execute", "revenue.read"];
  shell.registerAgent({
    id: "analyst",
    name: "Analyst",
    aiProvider: "mock-ai",
    instructions: "Read company totals.",
    permissions,
    allowedTools: ["company.revenue"],
  });
  await shell.start();
  const options = {
    principal: {
      id: "owner",
      permissions: [
        ...permissions,
        "agents.invoke",
        "agents.analyst",
        "executions.read",
      ],
    },
  };
  const direct = await shell.executeTool("company.revenue", input, options);
  const reply = await shell.invokeAgent("analyst", "Revenue today?", options);
  assert.deepEqual(direct.output, { cents: 12500, currency: "USD" });
  assert.deepEqual(JSON.parse(reply.text ?? ""), direct.output);
  assert.equal(shell.history(options.principal).length, 3);
  console.log(
    "Mock company",
    direct.output,
    reply.text,
    shell.history(options.principal).map((r) => r.kind),
  );
} finally {
  await shell.stop();
  await new Promise((resolve) => server.close(() => resolve(undefined)));
}
