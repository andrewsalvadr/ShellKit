# A portable module

Use [custom-module.js](../examples/custom-module.js) as a runnable template. A manifest has a unique id, display name and three-part numeric version. Add description, configSchema, tools, events, eventHandlers, schedules and lifecycle hooks as needed. The SDK checks local declarations. Validation checks references across the whole host.

## Connecting two modules

This fragment assumes an unstarted shell. Register either order.

```js
shell.registerModule({
  id: "source",
  name: "Local rows",
  version: "0.1.0",
  provides: ["records.read"],
  setup() {
    return { "records.read": { list: () => [1, 2] } };
  },
});
shell.registerModule(reporting);
```

Setup receives `{config, dependencies}`. The host projects only required capabilities and declared optional ones. An absent optional service is undefined. The return value maps provided names to services. A provided name without a corresponding export is a marker with value true. Use markers for feature discovery and call protected operations through the executor. Never expose a privileged raw operation as a public tool shortcut.

The loader visits providers before consumers. Duplicate capability owners, missing required services, reference cycles and unknown events fail before setup. Dependencies describe presence. The host must also test method signatures and resource policies. For modules that own resources, use a factory with private state per host and a dispose hook safe after partial setup. A module can own its own database without sharing runtime storage.

Register individual tools using `registerTool`. To register handlers or schedules, include them in a small module. See [events](events.md).
