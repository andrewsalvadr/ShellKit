// The smallest host needs only a module and an authorized principal.
import { createShellKit } from "@shellkit/core";
import { greeter } from "@shellkit/examples";

const shell = createShellKit();
shell.registerModule(greeter);
await shell.start();

const principal = {
  id: "local",
  permissions: ["tools.execute", "greeter.use"],
};

const result = await shell.executeTool(
  "greeter.hello",
  { name: "Andrew" },
  { principal },
);

console.log(result.output.greeting);
await shell.stop();
