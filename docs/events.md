# Events and interval tasks

Study [reporting.js](../packages/examples/src/reporting.js) alongside [the host](../examples/event-driven.js). Declare events as `{type, schema, version}` with schema describing data. Handler declarations have id, type and handler(event, context). Other modules can subscribe to a declared event. The following call assumes a running reporting host and a verified publisher.

```js
await shell.dispatch(
  { id: "report-1", type: "report.requested", version: 1, data: {} },
  { principal },
);
```

Missing IDs get a UUID. Source defaults to host and version to one. ShellKit adds an ISO timestamp and correlation ID. Nested dispatch carries causationId. Use stable upstream IDs for redelivery. The runtime claims the principal, type and ID tuple before calling handlers. Repeats return duplicate, even after a handler failure. Reconcile failed work explicitly.

Handlers run sequentially in registration order. One failure is recorded and later handlers still run. Inspect outcomes and parent status, including failed or awaiting_approval. Return the awaited operation to propagate its status. Nested dispatch stops after eight levels. Context authority expires when its callback ends. Await all work.

## Scheduler

Provide schedules with id, positive integer intervalMs up to 2147483647, principal and handler(context). A task needs schedules.run. Each task skips ticks while busy. Its failures are recorded, with the next tick independent. A host with no schedules creates no timers.

The first tick is after one interval. Time zones and daylight saving do not change elapsed intervals. There is no calendar scheduling, replay of downtime or coordination across workers. Stop removes timers and drains work. Handlers must settle. Use manualClock from @shellkit/testing and await clock.advance(milliseconds) to simulate elapsed time.
