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

The loader visits providers before consumers. Duplicate capability owners, missing required services, reference cycles and unknown events fail before setup. The host must also test method signatures and resource policies. For modules that own resources, use a factory with private state per host and a dispose hook safe after partial setup. A module can own its own database without sharing runtime storage.

Register individual tools using `registerTool`. To register handlers or schedules, include them in a small module. See [events](events.md).

## What does this service have to do?

The reporting module needs to call list() on the records service. It can also send a reminder if the host adds messaging. Declare those expectations in the manifest.

```js
const requires = [
  { capability: "records.read", methods: ["list"] },
  { capability: "messaging.send", optional: true, methods: ["send"] },
];
```

The same rules work in a tool's requires array. A requirement without methods still checks only for a registered capability. If you include methods, list one or more unique names. ShellKit checks that each name refers to a function. It accepts methods on class instances. It never calls a method to test it. The host still needs tests for inputs, returned values and authorization.

- **No provider** gives MISSING_CAPABILITY unless the requirement is optional. The message says when a disabled module would have provided it.
- **An incompatible adapter** gives INVALID_CAPABILITY during validate() or start(), before setup. This also applies when an optional adapter is present.
- **An incompatible module export** gives INVALID_CAPABILITY during initialize(), once setup has returned. ShellKit disposes acquired resources in reverse order before any dependent setup runs.

For example, `reporting requires list() on records.read from broken` identifies the consumer, the missing method, the capability and the provider to fix.

## Reusing a manifest safely

Registration copies module and tool data, including permissions, schemas, requirements and scheduler principals. Later edits to the original object apply only to future registrations. Executable functions still share their closures, and injected services keep their own state. Use a separate factory call for each host when a callback or service holds mutable data.
