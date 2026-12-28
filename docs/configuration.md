# Configuration and lifecycle

```js
import { createShellKit } from "@shellkit/core";
import { calculator } from "@shellkit/examples";
const shell = createShellKit({
  configuration: {
    name: "Local office",
    timezone: "UTC",
    history: true,
    retention: 500,
    approvalMs: 300000,
    modules: { calculator: { enabled: true, config: {} } },
  },
});
shell.registerModule(calculator);
console.log(shell.validate());
await shell.initialize();
await shell.start();
console.log(shell.health(), shell.inspect());
await shell.stop();
```

Each key must match registered code. Even a disabled typo fails. Registered modules default to enabled. Omit the registration and its settings to remove it completely. An empty name, invalid time zone, unknown setting or nonpositive retention fails. Name and time zone are optional descriptive settings. Clock intervals use elapsed milliseconds.

Keep public display settings in the host. Supply policy, summarize, clock and storage alongside configuration. Pass nonsecret feature values to the relevant module config. Register agent profiles separately. Close over credentials inside server-side services. Core reads no environment files. Copy [.env.example](../.env.example) locally if needed and load it with Node's `--env-file=.env` option.

Validate has no setup side effects. Start can perform validation and initialization automatically. A failed setup triggers reverse disposal. A failed validation allows correction before initialization. Call stop when abandoning the instance to close registered adapters. Stop drains admitted work. Build a new instance to reconfigure.
