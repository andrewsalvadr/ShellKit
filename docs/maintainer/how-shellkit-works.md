# How ShellKit works

Think about adding a reporting feature to two companies. One keeps records in a local file. The other has an API. Both want to count records. Put the counting operation in a module and give each host a different records.read service. That is the part you can reuse. Each business still owns its dashboard, identity rules and data.

```text
Application chooses trusted code and settings
    -> catalog connects names to capabilities
    -> setup receives only declared dependencies
    -> start activates channels and timers
    -> calls go through permission and schema checks
    -> stop drains work and disposes resources
```

## Follow the report button

A verified publisher sends report.requested. The dispatcher checks permission, version and data. It records a duplicate key and calls the handler. The handler requests reporting.generate using its inherited identity. The executor checks tools.execute and reporting.read. The module counts the rows returned by its injected service. Three linked records describe the event, handler and tool.

Try [the event example](../../examples/event-driven.js). It also runs the report on an interval. No agent is needed.

## Follow the same idea through an agent

In [the company example](../../examples/existing-business-api.js), the host registers finance and its HTTP service. A user with analyst access asks for revenue. ShellKit sends the model only the tool definitions allowed by both the user and the profile. The model suggests a name and arguments. ShellKit checks access again, validates the input and asks the handler to run. Only the adapter has the credential. The model sees the approved result and can describe it.

An agent cannot create new permissions. Pending review ends the turn. Retrieved text and model output are untrusted. The developer must still choose safe tools and verify actual business outcomes.

## What changes for another host?

Keep the loader and executor. Change which modules are enabled, how services work and which people may use them. Read the [matrix](../module-matrix.md) before moving a feature. An undeclared dependency usually means the module is relying on something hidden in its original application.
