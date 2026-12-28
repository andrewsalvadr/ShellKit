# Follow one call from start to finish

In the cloned repository use `nvm install`, `nvm use` and `npm ci`. Run `npm start` and open [quick-start.js](../examples/quick-start.js). You can read each line as a host decision.

1. Create an empty runtime. A second call creates a separate set of registries.
2. Register greeter. A **module** groups functionality. Its **tool** is one operation you can call.
3. Start. A **registry** is a lookup table by ID. ShellKit checks the references and runs setup hooks before accepting work.
4. Pass a **principal**, the identity and permissions your server verified. A permission is an exact string.
5. Execute `greeter.hello`. Try removing `greeter.use`. Expect `PERMISSION_DENIED` and a message naming the missing permission. Put it back and misspell `name`. Expect `INVALID_INPUT`.
6. Stop the runtime. Long-running hosts should use a finally block or an application shutdown hook.

A **capability** names what another block can do. An **adapter** translates that promise to a particular system. An **agent** asks to use tools. A **channel** translates messages. A **correlation ID** links the records from one request. The [terminology page](terminology.md) explains every other word.

Next, follow the [examples in order](../examples/README.md) and try the [plug-in checklist](module-matrix.md).

## Where do I put my own code?

The easiest place is a new file in the examples folder. Imports such as `@shellkit/core` work there without another installation, and `npm run check` checks its types.

ShellKit is not published on npm. To use it from a separate project on the same computer, pack it into local archives. Run this in the ShellKit repository.

```sh
npm run types
mkdir -p ../shellkit-packages
npm pack --workspaces --pack-destination ../shellkit-packages
```

Then run this in your project. Its package.json needs `"type": "module"`.

```sh
npm install ../shellkit-packages/shellkit-*.tgz
```

Always install all seven archives together, because they depend on each other by exact version. The archives are copies. After changing ShellKit, pack and install them again. TypeScript projects get types from the same archives. See the [strict TypeScript client](../tests/consumer.ts).
