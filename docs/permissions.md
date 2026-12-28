# Who may do what?

The host asserts `{id,permissions}`. Authenticate users, scheduled services and webhook senders independently. There are no wildcard grants. Missing privileges deny the request.

| Action                    | Required grants                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------ |
| Direct tool               | tools.execute plus every requiredPermissions entry                                                     |
| Agent turn                | agents.invoke and agents.<profile ID>                                                                  |
| Agent tool                | Same tool grants present on both principal and profile, plus allowlist membership                      |
| Knowledge                 | knowledge.search tool grants, knowledge.<collection>.read and profile collection membership for agents |
| Publish                   | events.publish and events.<event type>                                                                 |
| Schedule                  | schedules.run on its service principal plus nested operation grants                                    |
| REST registry             | registry.read                                                                                          |
| History                   | executions.read across this instance                                                                   |
| List or resolve approvals | approvals.resolve across this instance                                                                 |

Add an application-level resource decision at creation time. This example restricts the host to a single kind of call. The policy must return true explicitly.

```js
const shell = createShellKit({
  policy: ({ tool, principal, input }) =>
    tool === "orders.read" && input.owner === principal.id,
});
```

In a real application look up ownership using trusted records. Never trust a submitted owner field alone. The policy guards tool calls. It cannot constrain arbitrary installed code or enforce tenant separation for history. Use isolated hosts where audiences differ.
