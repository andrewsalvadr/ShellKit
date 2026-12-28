// Simulate a delivery that succeeds but loses its first response. No external messaging.
import assert from "node:assert/strict";
import { createShellKit, ShellKitError } from "@shellkit/core";
import { fields, label } from "@shellkit/contracts";

const shell = createShellKit({
  configuration: { requireIndependentReviewer: true },
  summarize: (_id, input) => ({ destination: "demo", message: input.message }),
});

const outbox = new Map();

shell.registerTool({
  id: "demo.notify",
  name: "Notify",
  description: "Send one mock reminder",
  sideEffect: "external-communication",
  requiredPermissions: ["demo.send"],
  inputSchema: fields({ message: label }),
  outputSchema: fields({ sent: { type: "boolean" } }),
  idempotent: true,
  retries: 1,
  /** Model a destination that remembers its own receipts across retries. */
  handler({ message }, { idempotencyKey }) {
    if (!outbox.has(idempotencyKey)) {
      outbox.set(idempotencyKey, message);
      throw new ShellKitError("PROVIDER_ERROR", "Simulated lost response");
    }

    return { sent: true };
  },
});

const principal = { id: "sender", permissions: ["tools.execute", "demo.send"] };

const reviewer = {
  id: "reviewer",
  permissions: ["approvals.resolve", "executions.read"],
};

const input = { message: "Demo reminder" };
const request = { principal, idempotencyKey: "reminder-42" };
await shell.start();

try {
  const first = await shell.executeTool("demo.notify", input, request);
  const repeated = await shell.executeTool("demo.notify", input, request);
  assert(first.approvalId);
  assert.equal(first.approvalId, repeated.approvalId);
  assert.equal(outbox.size, 0);
  shell.resolveApproval(first.approvalId, "approve", reviewer);
  const approved = { ...request, approvalId: first.approvalId };
  const result = await shell.executeTool("demo.notify", input, approved);
  assert.equal(result.output.sent, true);
  const [record] = shell.history(reviewer);
  assert.equal(record.attempts, 2);
  assert.equal(outbox.size, 1);
  await assert.rejects(shell.executeTool("demo.notify", input, approved), {
    code: "DUPLICATE_ACTION",
  });

  console.log("Mock reminder: one approval, two attempts, one delivery.");
} finally {
  await shell.stop();
}
