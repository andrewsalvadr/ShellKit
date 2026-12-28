// Print the REST API description (OpenAPI) without starting a server.
import { createShellKit } from "@shellkit/core";
import { createApi } from "@shellkit/api";

const shell = createShellKit();
await shell.start();
const api = await createApi(shell, { authenticate: () => undefined });
console.log(JSON.stringify(api.swagger(), null, 2));
await api.close();
