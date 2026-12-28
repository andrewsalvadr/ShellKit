// Local server. Supply a random development token through the environment.
import { createShellKit } from "@shellkit/core";
import { createApi, bearer } from "@shellkit/api";
import { calculator } from "@shellkit/examples";

const token = process.env.SHELLKIT_TOKEN;
if (!token) throw Error("Set SHELLKIT_TOKEN first");
// Choose another port with PORT. Zero lets the system pick a free one.
const port = Number(process.env.PORT ?? 3030);
const shell = createShellKit();
shell.registerModule(calculator);
await shell.start();

const principal = {
  id: "developer",
  permissions: [
    "registry.read",
    "tools.execute",
    "calculator.execute",
    "executions.read",
  ],
};

const app = await createApi(shell, {
  authenticate: bearer(new Map([[token, principal]])),
});

console.log(await app.listen({ host: "127.0.0.1", port }));

for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => app.close());
