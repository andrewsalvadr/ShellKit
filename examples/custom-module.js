// Each host supplies different settings and chooses its own combination of modules.
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import { fields, label } from "@shellkit/contracts";
import { defineTool, defineModule } from "@shellkit/sdk";
import { calculator } from "@shellkit/examples";

const welcome = defineTool({
  id: "welcome.show",
  name: "Welcome",
  description: "Read the configured welcome",
  sideEffect: "read-only",
  requiredPermissions: ["welcome.read"],
  inputSchema: fields({}),
  outputSchema: fields({ message: label }),
  /** Return the message that this host configured. */
  handler: (_input, { config }) => ({ message: config.message }),
});

const module = defineModule({
  id: "welcome",
  name: "Welcome",
  version: "0.1.0",
  configSchema: fields({ message: label }),
  tools: [welcome],
});

for (const enabled of [true, false]) {
  const shell = createShellKit({
    configuration: {
      modules: {
        welcome: { config: { message: "Welcome!" } },
        calculator: { enabled },
      },
    },
  });

  shell.registerModule(module);
  shell.registerModule(calculator);
  await shell.start();
  const principal = {
    id: "visitor",
    permissions: ["tools.execute", "welcome.read"],
  };

  const result = await shell.executeTool("welcome.show", {}, { principal });
  assert.equal(result.output.message, "Welcome!");
  assert.equal(shell.inspect().tools.includes("calculator.add"), enabled);
  console.log(shell.inspect().modules, result.output);
  await shell.stop();
}
