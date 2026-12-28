# Follow one call from start to finish

In the cloned repository use `nvm install`, `nvm use` and `npm ci`. Run `npm start` and open [quick-start.js](../examples/quick-start.js). You can read each line as a host decision.

1. Create an empty runtime. A second call creates a separate set of registries.
2. Register greeter. A **module** groups functionality. Its **tool** is one operation you can call.
3. Start. A **registry** is a lookup table by ID. ShellKit checks the references and runs setup hooks before accepting work.
4. Pass a **principal**, the identity and permissions your server verified. A permission is an exact string.
5. Execute `greeter.hello`. Try removing `greeter.use`. Expect `PERMISSION_DENIED`. Put it back and misspell `name`. Expect `INVALID_INPUT`.
6. Stop the runtime. Long-running hosts should use a finally block or an application shutdown hook.

A **capability** names what another block can do. An **adapter** translates that promise to a particular system. An **agent** asks to use tools. A **channel** translates messages. A **correlation ID** links the records from one request.

Next try the [plug-in checklist](module-matrix.md). Everything runs as JavaScript. For IDE support, run `npm run types` and read the [TypeScript consumer](../tests/consumer.ts). Use public package imports in an ESM project. For another local repository, pack all seven workspaces after generating declarations, install the tarballs together and keep their versions aligned. No package publication is assumed.
