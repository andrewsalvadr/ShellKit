// A module owns its event, schedule and operations. The host chooses the data source.
import { defineModule } from "@shellkit/sdk";
import { fields } from "@shellkit/contracts";
const empty = fields({});
export const reporting = defineModule({
  id: "reporting",
  name: "Demo reporting",
  version: "0.1.0",
  requires: [
    { capability: "records.read", methods: ["list"] },
    { capability: "messaging.send", methods: ["send"], optional: true },
  ],
  provides: ["reporting.generate"],
  tools: [
    {
      id: "reporting.generate",
      name: "Report",
      description: "Count demo records",
      inputSchema: empty,
      outputSchema: fields({ count: { type: "integer", minimum: 0 } }),
      sideEffect: "read-only",
      requiredPermissions: ["reporting.read"],
      handler: async (_input, { dependencies }) => ({
        count: (await dependencies["records.read"].list()).length,
      }),
    },
    {
      id: "reporting.notify",
      name: "Notify",
      description: "Send a mock report reminder if configured",
      inputSchema: empty,
      sideEffect: "external-communication",
      requiredPermissions: ["reporting.notify"],
      handler: (_input, ctx) =>
        ctx.dependencies["messaging.send"]?.send(
          "demo",
          "Report ready",
          ctx,
        ) ?? { sent: false },
    },
  ],
  events: [{ type: "report.requested", schema: empty }],
  eventHandlers: [
    {
      id: "report-request",
      type: "report.requested",
      handler: (_event, ctx) => ctx.executeTool("reporting.generate", {}),
    },
  ],
  schedules: [
    {
      id: "hourly-report",
      intervalMs: 3600000,
      principal: {
        id: "report-clock",
        permissions: ["schedules.run", "tools.execute", "reporting.read"],
      },
      handler: (ctx) => ctx.executeTool("reporting.generate", {}),
    },
  ],
});
