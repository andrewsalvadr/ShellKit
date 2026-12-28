# n8n

**Status: documentation only.** Read the [shared rules](README.md) first.

| Question           | Answer                                                            |
| ------------------ | ----------------------------------------------------------------- |
| What does it do?   | Runs visual workflows that connect many services                  |
| Where does it fit? | Either ShellKit starts a workflow, or a workflow calls ShellKit   |
| Extension type     | An automation.run adapter, or no extension when n8n is the client |
| You need           | An n8n instance and permission to edit the workflow               |
| Access             | One secret per workflow                                           |
| Environment        | WORKFLOW_ORIGIN and WORKFLOW_TOKEN                                |

## ShellKit starts a workflow

1. Add a [Webhook node](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/) that accepts POST.
2. Choose header authentication. Use the header name `Authorization` and the value `Bearer` followed by your secret, because httpService sends that header.
3. Copy the path from the production URL. The test URL only works while you are listening for a test event in the editor.
4. Connect it to the automation capability.

```js
const workflows = httpService({
  baseURL: process.env.WORKFLOW_ORIGIN,
  token: process.env.WORKFLOW_TOKEN,
  endpoints: {
    remind: { method: "POST", path: "/webhook/remind", schema: reminder },
  },
});
shell.registerAdapter({
  id: "n8n",
  capability: "automation.run",
  service: {
    run: (action, input, ctx) => workflows.request(action, input, ctx.signal),
  },
});
```

The path and the reminder schema are examples. The tool that calls run should be marked external-communication so that it waits for approval. Input is the validated tool input. Output is the JSON that your workflow returns.

A workflow can reply before it finishes. Treat an early reply as "accepted", not as "done". Send the idempotency key in the body and let the workflow store it, so a repeated request does nothing twice.

## A workflow calls ShellKit

Use an [HTTP Request node](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/) with the [REST API](../api-reference.md).

| Field           | Value                                                                                   |
| --------------- | --------------------------------------------------------------------------------------- |
| Method and path | POST `/api/v1/tools/calculator.add/execute`                                             |
| Authentication  | Header `Authorization` with `Bearer` and the ShellKit token, saved as an n8n credential |
| JSON body       | `{"input":{"a":2,"b":3}}`                                                               |
| Result          | Read `data.output.result` and check `data.status`                                       |

Give that token a principal with only tools.execute and calculator.execute. An n8n server on another machine cannot reach 127.0.0.1 on your laptop.

## Test it

1. Use mockAutomation in place of the adapter.
2. With a test workflow, check a wrong secret, a repeated key and a slow reply.
3. Set a timeout on both sides and check the workflow's execution list when a result is unclear.

## Limitations

ShellKit cannot see what a workflow does after it replies. Do not let a workflow call the tool that started it. Exported workflows can contain private details, so review them before sharing.
