# Two to three minute walkthrough

**0:00 — Show the README**

ShellKit is an open-source framework for developers and automation specialists. Imagine two companies asking you to automate a report. Each has different data and different people who can see it. You still need a way to check permissions, connect an API, run an operation and understand what happened. ShellKit gives you those common pieces. The company decides what business operations it wants.

**0:30 — Run npm start**

This is a small JavaScript application. It creates a runtime, registers a greeting module and runs a tool. A module is a group of related features. A tool is one operation you can call. Even here the caller needs permission. There is no AI account involved.

**0:55 — Run the event example**

Here the reporting module says it needs a service that can read records. The first host supplies one row. The second supplies two. The same module works in both. You can also use a business event or an hourly timer to trigger work. The execution history shows which handler and tool ran.

**1:25 — Run the company API example**

This temporary server represents an existing company system. I can ask for revenue directly or let a simulated AI agent request the same tool. The agent proposes the call. ShellKit checks the arguments and permissions. The API supplies the actual number. The agent receives that result without seeing the API credential.

**1:55 — Show the approvals example**

Here a mock notification pauses for review. The reviewed arguments must match when the caller tries again. The outbox changes only after approval. These examples use local state, so they are for learning and testing.

**2:20 — Close on the roadmap**

The next project could put the same framework behind a virtual company. I want to show simulated clicks, payments and reports, then privately demonstrate selected live integrations. The public framework today includes the execution engine, examples, tests and optional HTTP API. The business simulator and live service connections are future work.
