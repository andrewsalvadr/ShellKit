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
let companyRequests = 0;

const server = createServer((req, res) => {
  companyRequests++;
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

          /** Ask the company API for today's revenue. */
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

  // ShellKit refuses both calls before the company API is contacted.
  const guest = { id: "guest", permissions: ["tools.execute"] };
  await assert.rejects(
    shell.executeTool("company.revenue", input, { principal: guest }),
    { code: "PERMISSION_DENIED" },
  );

  await assert.rejects(
    shell.executeTool(
      "company.revenue",
      { ...input, url: "https://other.example" },
      options,
    ),
    { code: "INVALID_INPUT" },
  );

  assert.equal(companyRequests, 0);

  const direct = await shell.executeTool("company.revenue", input, options);
  const reply = await shell.invokeAgent("analyst", "Revenue today?", options);
  assert.deepEqual(direct.output, { cents: 12500, currency: "USD" });
  assert.deepEqual(JSON.parse(reply.text ?? ""), direct.output);
  assert.equal(companyRequests, 2);

  // History is newest first. It records outcomes, never amounts or credentials.
  const history = shell.history(options.principal);
  assert.deepEqual(
    history.map(({ kind, status }) => kind + " " + status),
    [
      "agent succeeded",
      "tool succeeded",
      "tool succeeded",
      "tool failed",
      "tool denied",
    ],
  );

  assert(!JSON.stringify([direct, reply, history]).includes(token));
  console.log("Direct call:", direct.output);
  console.log("Mock agent:", reply.text);
  console.log("Company requests:", companyRequests);
  for (const { kind, status, error } of history.reverse())
    console.log("-", kind, status, error ?? "");
} finally {
  await shell.stop();
  await new Promise((resolve) => server.close(() => resolve(undefined)));
}
