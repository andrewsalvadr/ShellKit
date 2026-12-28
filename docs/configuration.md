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

The agents and channels sections use the same switch, for example `agents: { business: { enabled: false } }`. Only modules accept a config value.

Each key must match registered code. Even a disabled typo fails. Registered modules, agents and channels default to enabled. Omit the registration and its settings to remove it completely. An empty name, invalid time zone, unknown setting or nonpositive retention fails. Name and time zone are optional descriptive settings. Clock intervals use elapsed milliseconds.

Keep public display settings in the host. Supply policy, summarize, clock, storage and onHistoryError alongside configuration. A misspelled setting fails immediately, because ignoring a typo in policy would leave the host unprotected. The retention setting limits both execution history and finished approval requests. See [storage failures](storage.md) for onHistoryError. A custom clock's now method must return milliseconds as a number. Pass nonsecret feature values to the relevant module config. Register agent profiles separately. Close over credentials inside server-side services. Core reads no environment files. Copy [.env.example](../.env.example) locally if needed and load it with Node's `--env-file=.env` option.

## Lifecycle at a glance

Use `shell.health().state` to see where the current instance is.

| State        | What the host can do                                              |
| ------------ | ----------------------------------------------------------------- |
| created      | Register components, inspect the plan and validate.               |
| initializing | Wait for module setup in dependency order.                        |
| initialized  | Call start to activate entry points or stop to release resources. |
| starting     | Wait for channel setup and timer registration.                    |
| running      | Submit requests, events and agent turns.                          |
| stopping     | Wait for admitted work and cleanup. New work is refused.          |
| stopped      | Inspect retained history or build a new instance.                 |

Calling start on a fresh host performs initialization automatically. Await each step when using initialize explicitly. Concurrent start attempts reject with INVALID_STATE. Validation runs before setup. If the plan is missing a service, register it on the same instance and try again. To abandon a host, call stop even if setup never began. Registered adapters may already own resources.

## Shutdown during startup

If the host requests shutdown during setup, ShellKit waits for the current hook. It skips subsequent hooks and rejects the interrupted startup with STARTUP_CANCELLED if the hook succeeded. If the hook itself failed, startup reports that failure. Await both promises when racing startup against an external shutdown request.

Overlapping stop calls share one shutdown. Timers are cancelled first, in reverse registration order. The runtime drains admitted executions and pending channel identity lookups. A lookup finishing during shutdown cannot start an agent turn. Channels, modules and adapters are then disposed in reverse acquisition order. Each cleanup is attempted once. After completion, calling stop again is safe.

## When a hook fails

A setup hook can acquire a resource and fail partway through. Write its dispose hook so it can handle partial setup. If startup and cleanup both fail, the startup promise rejects with an AggregateError. Its cause is the original failure and its errors array lists that failure first, followed by cleanup failures. Ordinary shutdown also uses AggregateError when any releases fail. Keep these diagnostics private.

Hooks, identity lookups and awaited work must settle. Use application-specific timeouts for external operations. Do not await the host's stop method inside a hook or task that shutdown must wait for. Signal the host to stop outside that callback. A custom clock's every method must return a cancellation function for each installed timer.

Run `node --test tests/lifecycle.test.js` to follow these transitions with controlled asynchronous hooks.
