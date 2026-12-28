# Who may do what?

The host asserts `{id,permissions}`. Authenticate users, scheduled services and webhook senders independently. There are no wildcard grants. Missing privileges deny the request. The JavaScript entry points require a principal with a nonempty ID and an array of unique grants. Missing or malformed identities produce PERMISSION_DENIED. Fastify copies the verified account before parsing a request body. Refreshing your account cache affects subsequent requests. For immediate revocation, check current ownership and access in a server-side policy before performing sensitive work.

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

Agent IDs and event types can have up to 121 characters, so that the full permission stays valid. An agent cannot be named invoke and an event cannot be named publish, because their own permission would equal the general one.

A caller without tools.execute receives the same denial for known and unknown tools. Agent invocation checks both grants before reporting an unknown profile. Grant registry.read only to clients that need to list registered components.

To require a different principal for approval decisions, enable [independent review](approvals.md). The reviewer still needs approvals.resolve.

## Check ownership at execution time

This small host uses a trusted ownership table. The caller supplies an order ID. The server determines the owner. The policy must return true explicitly.

```js
import { createShellKit } from "@shellkit/core";

const owners = new Map([["order-42", "customer-1"]]);
const shell = createShellKit({
  policy: ({ tool, principal, input }) =>
    tool === "orders.read" && owners.get(input.orderId) === principal.id,
});
```

The orders.read tool would validate orderId in its input schema. Replace the example table with a trusted repository. The policy sees the intersection of caller and profile grants on agent calls. It runs again when an approved action is resubmitted. The policy guards tool calls. It cannot constrain arbitrary installed code or enforce tenant separation for history. Use isolated hosts where audiences differ.
