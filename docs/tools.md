# Tools

A tool is one operation, such as adding two numbers or reading revenue. You can call it directly, from an agent, from an event or on a schedule. Start with [the calculator](../packages/examples/src/basic.js), then read [custom-module.js](../examples/custom-module.js).

```js
import { fields } from "@shellkit/contracts";
import { defineTool } from "@shellkit/sdk";

const double = defineTool({
  id: "math.double",
  name: "Double",
  description: "Multiply a number by two",
  inputSchema: fields({ value: { type: "number" } }),
  outputSchema: fields({ result: { type: "number" } }),
  requiredPermissions: ["math.use"],
  sideEffect: "read-only",
  handler: ({ value }) => ({ result: value * 2 }),
});
```

`fields` describes an object. Every listed property is required and other properties are refused. Pass a list of names as the second argument to require only those.

## Settings

| Setting             | Required | Meaning                                                                                           |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------- |
| id                  | Yes      | A unique name with a dot, such as math.double. Start with a letter or digit, up to 128 characters |
| name, description   | Yes      | Text for people and models. A clear description helps a model choose correctly                    |
| inputSchema         | Yes      | JSON Schema for the arguments. Values are never converted                                         |
| requiredPermissions | Yes      | At least one permission                                                                           |
| sideEffect          | Yes      | read-only, internal-write, external-communication, financial or destructive                       |
| handler             | Yes      | The function that does the work                                                                   |
| outputSchema        | No       | Checks the result before anyone sees it                                                           |
| requires            | No       | Services the handler needs. See [modules](modules.md)                                             |
| approval            | No       | Set true to ask for approval even for a read                                                      |
| timeoutMs           | No       | Deadline for the whole call. The default is 10000                                                 |
| retries             | No       | Up to 3 extra attempts after PROVIDER_ERROR                                                       |
| idempotent          | No       | Set true only if the destination ignores a repeated key. Callers must then send an idempotencyKey |

Every side effect other than read-only waits for [approval](approvals.md). A write needs idempotent before it can use retries.

## What the handler receives

`handler(input, context)` gets a copy of the checked input. The context contains:

- `dependencies`, the services you declared in requires
- `config`, the settings of the tool's module
- `principal`, the caller's ID and effective permissions
- `signal`, which you should pass to network calls
- `idempotencyKey` and `correlationId`
- `agentId` and `collections` when an agent made the call

Return plain JSON values. Leave out headers, credentials and private fields. The context contains no way to reach the rest of the runtime.

## Call it

```js
const result = await shell.executeTool(
  "math.double",
  { value: 6 },
  { principal },
);
```

The options can also contain signal, correlationId, idempotencyKey and approvalId. The result has a status, an executionId, a correlationId and either output or an approvalId. A failed call throws a ShellKitError. [Architecture](architecture.md#the-path-of-one-tool-call) lists every check in order.
