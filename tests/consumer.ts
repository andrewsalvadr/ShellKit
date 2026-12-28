// Compile a strict client using only published entry points.
import { createShellKit } from "@shellkit/core";
import { defineTool } from "@shellkit/sdk";
import { fields, type Principal, type AI } from "@shellkit/contracts";
import { calculator } from "@shellkit/examples";
import { mockAI } from "@shellkit/testing";
import { httpService } from "@shellkit/http";
import { createApi } from "@shellkit/api";
const shell = createShellKit();
const principal: Principal = {
  id: "dev",
  permissions: ["tools.execute", "example.read"],
};
const service: AI = mockAI().service;
shell.registerAdapter({ id: "local", capability: "ai.local", service });
shell.registerModule(calculator);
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
await shell.executeTool("example.read", {}, { principal });
await shell.stop();
void [httpService, createApi];
