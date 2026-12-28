// Translate a model's own format into ShellKit's AI contract, then swap the provider.
// The model is a small local server with fixed replies. No real AI service is contacted.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { ShellKitError, fields } from "@shellkit/contracts";
import { createShellKit } from "@shellkit/core";
import { calculator } from "@shellkit/examples";
import { httpService } from "@shellkit/http";
import { defineAIProvider } from "@shellkit/sdk";
import { mockAI } from "@shellkit/testing";

const token = randomUUID();

/**
 * Pretend to be a model with an invented format. It asks for the first function
 * it is offered, then describes the function's answer.
 * @param {any} request - Body in the model's format.
 * @returns {object} Reply in the model's format.
 */
function fakeModel({ prompt, functions, answers }) {
  if (prompt.includes("nonsense")) return { kind: "poem" };
  if (answers.length)
    return { kind: "text", content: "The sum is " + answers[0].result };
  const [a, b] = prompt.match(/\d+/g).map(Number);
  return { kind: "call", name: functions[0].name, arguments: { a, b } };
}

const server = createServer(async (request, response) => {
  if (request.headers.authorization !== "Bearer " + token) {
    response.writeHead(401).end();
    return;
  }

  let body = "";
  for await (const chunk of request) body += chunk;
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify(fakeModel(JSON.parse(body))));
});

/**
 * Connect the fake model. Replace the two mappings for a real one.
 * @param {string} baseURL - Model server origin.
 */
function companyModel(baseURL) {
  const http = httpService({
    baseURL,
    token,
    allowPrivate: true,
    endpoints: {
      reply: {
        method: "POST",
        path: "/reply",
        schema: fields({
          prompt: { type: "string" },
          functions: { type: "array" },
          answers: { type: "array" },
        }),
      },
    },
  });

  return defineAIProvider({
    id: "company-model",
    /**
     * Translate ShellKit's request for the model, then translate its reply
     * back.
     */
    async generate({ messages, tools, results, signal }) {
      // Many models forbid dots in function names, so keep a way back to the tool ID.
      const names = new Map(
        tools.map(({ id }) => [id.replaceAll(".", "_"), id]),
      );

      /** @type {any} */
      const reply = await http.request(
        "reply",
        {
          prompt: messages.at(-1)?.text ?? "",
          functions: [...names].map(([name, id]) => ({
            name,
            schema: tools.find((tool) => tool.id === id)?.inputSchema,
          })),
          answers: results.map(({ output }) => output),
        },
        signal,
      );

      if (reply.kind === "text") return { type: "final", text: reply.content };
      const tool = names.get(reply.name);
      // Never guess what an unknown reply meant. ShellKit reports PROVIDER_ERROR.
      if (reply.kind !== "call" || !tool)
        throw new ShellKitError("PROVIDER_ERROR", "Unsupported model reply");
      // Only propose the call. ShellKit checks and runs it.
      return { type: "tool", tool, input: reply.arguments };
    },
  });
}

const permissions = ["tools.execute", "calculator.execute"];

const principal = {
  id: "owner",
  permissions: [...permissions, "agents.invoke", "agents.helper"],
};

/**
 * Build the same application around any AI provider.
 * @param {import("@shellkit/contracts").Adapter} provider - AI adapter.
 */
async function startHost(provider) {
  const shell = createShellKit();
  shell.registerModule(calculator);
  shell.registerAdapter(provider);
  shell.registerAgent({
    id: "helper",
    name: "Helper",
    instructions: "Add numbers with the calculator.",
    aiProvider: provider.id,
    allowedTools: ["calculator.add"],
    permissions,
  });

  await shell.start();
  return shell;
}

server.listen(0, "127.0.0.1");
await once(server, "listening");

try {
  const address = server.address();
  assert(address && typeof address !== "string");
  const shell = await startHost(
    companyModel("http://127.0.0.1:" + address.port),
  );

  try {
    const reply = await shell.invokeAgent("helper", "Add 19 and 23", {
      principal,
    });

    assert.equal(reply.text, "The sum is 42");
    console.log("Company model:", reply.text, "| tool calls:", reply.toolCalls);
    await assert.rejects(
      shell.invokeAgent("helper", "Say nonsense", { principal }),
      { code: "PROVIDER_ERROR" },
    );

    console.log("Unknown model reply: PROVIDER_ERROR, no tool ran");
  } finally {
    await shell.stop();
  }

  // The rest of the application stays the same with a different provider.
  const other = await startHost(
    mockAI([{ type: "final", text: "Hello from the replacement" }]),
  );

  const { text } = await other.invokeAgent("helper", "Hi", { principal });
  console.log("Mock provider:", text);
  await other.stop();
} finally {
  server.close();
}
