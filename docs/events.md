# Events and interval tasks

Study [reporting.js](../packages/examples/src/reporting.js) alongside [the host](../examples/event-driven.js). Declare events as `{type, schema, version}` with schema describing data. Handler declarations have id, type and handler(event, context). Other modules can subscribe to a declared event. Startup fails with EVENT_NOT_FOUND if no enabled module declares it. Set optional to true on a handler that should simply stay inactive when the other module is absent. The following call assumes a running reporting host and a verified publisher.

```js
await shell.dispatch(
  { id: "report-1", type: "report.requested", version: 1, data: {} },
  { principal },
);
```

Missing or undefined IDs get a new UUID, so those events are never treated as duplicates. Source defaults to host and version to one. ShellKit adds an ISO timestamp and correlation ID. Nested dispatch carries causationId. Use stable upstream IDs for redelivery. The runtime claims the principal, type and ID tuple before calling handlers. Repeats return duplicate, even after a handler failure. Reconcile failed work explicitly.

Handlers run sequentially in registration order. One failure is recorded and later handlers still run. Inspect outcomes and parent status, including failed or awaiting_approval. Return the awaited operation to propagate its status. Nested dispatch stops after eight levels. Context authority expires when its callback ends. Await all work.

## Read the outcome of a dispatch

Each entry in `outcomes` identifies the handler, its execution ID, correlation ID and status. A failed handler includes a safe error code. A handler returning a pending tool result includes the approval ID. An event can contain more than one pending action. Check all outcomes even when the overall status is failed.

When statuses differ, the first matching row determines the event status.

| Status            | Meaning                                                                           |
| ----------------- | --------------------------------------------------------------------------------- |
| failed            | A handler failed or returned a failed child event.                                |
| timed_out         | A handler or its returned operation exceeded a deadline.                          |
| cancelled         | An individual operation was cancelled.                                            |
| denied            | A handler lacked the necessary permission.                                        |
| awaiting_approval | A returned operation needs a reviewer.                                            |
| succeeded         | At least one handler succeeded or there were no subscribers.                      |
| duplicate         | All returned operations were duplicates, or the event itself was already claimed. |

A duplicate event claim skips dispatch and has no outcomes. A duplicate returned by a handler still appears in that handler's outcome.

An abort from the caller applies to the whole dispatch. ShellKit checks the signal between handlers and rejects with EXECUTION_CANCELLED. The running handler must cooperate with its signal and settle. Later handlers do not start. A claim made before cancellation remains in storage because earlier side effects might have happened.

## Follow one report through history

Run `node examples/event-driven.js`. The same host runs a direct call, an event and a timer. The example filters history by the event's correlationId and checks the parent links.

```text
event    report.requested     executionId A
handler  report-request       executionId B   parentExecutionId A
tool     reporting.generate   executionId C   parentExecutionId B
```

All three records carry the eventId. If the handler dispatches another event, that event gets its own eventId and carries the first event's ID as causationId. The correlationId stays the same across both events. Keep identifiers free of customer information and credentials.

## Scheduler

Provide schedules with id, positive integer intervalMs up to 2147483647, principal, handler(context) and an optional timeoutMs. A task needs schedules.run. Its failures are recorded, with the next tick independent. A host with no schedules creates no timers.

A task never overlaps itself. ShellKit skips a tick while the previous handler is still running and does not record the skipped tick. Different tasks can run at the same time.

### Set a deadline

Tools and agents have default deadlines. A scheduled handler has none unless you set timeoutMs, because some reports take a long time. Set one for any task that waits on something outside ShellKit.

```js
const schedule = {
  id: "hourly-sync",
  intervalMs: 3600000,
  timeoutMs: 60000,
  principal,
  handler: (ctx) => syncOrders({ signal: ctx.signal }),
};
```

At the deadline ShellKit records timed_out, aborts ctx.signal and refuses further calls through that context. JavaScript cannot force a function to stop, so pass the signal to your own network calls. If the handler ignores it, later ticks are skipped until it really finishes. Without a deadline, a handler that never finishes also prevents shutdown from finishing.

The first tick is after one interval. Time zones and daylight saving do not change elapsed intervals. There is no calendar scheduling, replay of downtime or coordination across workers. Stop removes timers and drains work. Handlers must settle. Use manualClock from @shellkit/testing and await clock.advance(milliseconds) to simulate elapsed time.

When a scheduled handler returns a pending tool call, the schedule and tool records both include the approvalId. A reviewer can look it up with listApprovals. Follow the [approval guide](approvals.md) before reissuing an operation. The next tick is a new run.

## Keys for tools called from tasks

An event handler or interval task can use `ctx.executeTool("demo.send", { order: 42 }, { idempotencyKey: "order-42" })`. The third argument accepts only the key. The runtime retains the original identity. Use a stable key for one intended operation and different keys for distinct operations. The event ID suppresses duplicate event delivery separately. If the tool pauses for review, a trusted host must reissue the exact action with the same identity, key and approval ID.
