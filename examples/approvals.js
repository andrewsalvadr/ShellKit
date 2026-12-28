// A mock delivery happens only after the reviewer approves and the requester retries.
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import { reporting } from "@shellkit/examples";
import { mockMessaging, mockAI } from "@shellkit/testing";

const shell = createShellKit({
  configuration: { requireIndependentReviewer: true },
  summarize: () => ({ destination: "demo", message: "Report ready" }),
});

const mock = mockMessaging();
shell.registerAdapter(mock);

shell.registerAdapter({
  id: "records",
  capability: "records.read",
  service: { list: () => [] },
});

shell.registerModule(reporting);

shell.registerAdapter(
  mockAI(({ results }) =>
    results.length
      ? { type: "final", text: JSON.stringify(results[0].output) }
      : { type: "tool", tool: "reporting.notify", input: {} },
  ),
);

const permissions = ["tools.execute", "reporting.notify"];

shell.registerAgent({
  id: "sender",
  name: "Sender",
  instructions: "Request a mock delivery",
  permissions,
  allowedTools: ["reporting.notify"],
  aiProvider: "mock-ai",
});

await shell.start();

try {
  const principal = {
    id: "user",
    permissions: [...permissions, "agents.invoke", "agents.sender"],
  };

  const reviewer = { id: "reviewer", permissions: ["approvals.resolve"] };
  const { approvalId } = await shell.invokeAgent("sender", "Send", {
    principal,
  });

  assert(approvalId);
  assert.equal(mock.outbox.length, 0);
  console.log(shell.listApprovals(reviewer));
  shell.resolveApproval(approvalId, "approve", reviewer);
  const result = await shell.invokeAgent("sender", "Send", {
    principal,
    approvalId,
  });

  assert.equal(mock.outbox.length, 1);
  console.log("Mock delivery", result.text);
} finally {
  await shell.stop();
}
