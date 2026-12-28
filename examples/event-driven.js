// Replace a records adapter without changing the reporting module or core.
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import { reporting } from "@shellkit/examples";
import { manualClock } from "@shellkit/testing";
for (const service of [{ list: () => [1] }, { list: async () => [1, 2] }]) {
  const clock = manualClock();
  const shell = createShellKit({ clock });
  shell.registerModule(reporting);
  assert.throws(shell.validate, /reporting requires records.read/);
  shell.registerAdapter({ id: "local", capability: "records.read", service });
  await shell.start();
  const principal = {
    id: "worker",
    permissions: [
      "events.publish",
      "events.report.requested",
      "tools.execute",
      "reporting.read",
      "executions.read",
    ],
  };
  const report = await shell.executeTool(
    "reporting.generate",
    {},
    { principal },
  );
  assert.equal(report.output.count, (await service.list()).length);
  const result = await shell.dispatch(
    { type: "report.requested", data: {} },
    { principal },
  );
  assert.equal(result.status, "succeeded");
  await clock.advance(3600000);
  const history = shell.history(principal);
  assert.equal(history.filter((item) => item.kind === "tool").length, 3);
  console.log(
    report.output,
    history.map((item) => item.kind),
  );
  await shell.stop();
}
