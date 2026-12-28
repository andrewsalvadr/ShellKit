# n8n workflows

**Design only.** An automation adapter can start an approved workflow. An n8n workflow can also be a client of the existing REST API. Use an isolated instance and credentials limited to the target workflow.

## ShellKit calls a workflow

Configure a [Webhook node](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/) with POST and header authentication. Record the correct environment URL privately. Keep WORKFLOW_ORIGIN and WORKFLOW_TOKEN server-side. Confirm test versus active production URLs. Use a fixed path and matching authorization header. If your gateway signs payloads, verify timestamp, signature and replay ID before starting work.

Implement `run(action,input,context)` with a fixed action lookup. Validate the body, pass an idempotency key, and map the response into a receipt such as `{accepted:true, jobId}`. Acceptance alone does not prove completion. Register `shell.registerAdapter({id:"workflow",capability:"automation.run",service})`. Use a reviewed write tool to call it. The receiving workflow must store duplicate keys before effects.

## Workflow calls ShellKit

Use [HTTP Request](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/) with POST, your trusted ShellKit origin plus `/api/v1/tools/calculator.add/execute`, bearer credentials and JSON body `{"input":{"a":2,"b":3}}`. Grant tools.execute and calculator.execute. Read data.output.result and check data.status. Never put tokens in workflow exports. A remote worker needs an authenticated reachable server. Its own loopback cannot reach your laptop.

Start with mockAutomation and the [REST fixture](../api-reference.md). In staging verify 5, a denied token, duplicate handling and a slow response. Set timeouts at both ends. Reconcile unknown delivery before retrying. Avoid triggering the same workflow recursively.
