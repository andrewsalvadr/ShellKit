# REST API v1

Generate OpenAPI directly from registered routes with `node scripts/openapi.js > /tmp/shellkit-openapi.json`. No web server starts during export. Every route describes its request, its data and the possible error codes. Tool input, tool output, event data and approval arguments appear as open values because each registered component defines its own contract.

## Start a local server

Run these commands in one terminal. The example registers only calculator. The token stays in that shell. Use `kill "$server"` at the end.

```sh
export SHELLKIT_TOKEN="$(node -p 'crypto.randomUUID()')"
node examples/api.js &
server=$!
```

After the server prints its address, try these calls.

```sh
curl -H "Authorization: Bearer $SHELLKIT_TOKEN" http://127.0.0.1:3030/api/v1/health
curl -H "Authorization: Bearer $SHELLKIT_TOKEN" -H 'Content-Type: application/json' \
  -d '{"input":{"a":2,"b":3}}' http://127.0.0.1:3030/api/v1/tools/calculator.add/execute
```

Success returns `{correlationId,data}`. Check data.status even on HTTP 200. For events, inspect each entry in data.outcomes. With executions.read, use its executionId in GET /api/v1/executions/:executionId and follow parentExecutionId to the originating event. See [combined event statuses](events.md). Failure returns `{correlationId,error:{code}}`. Authentication failures use 401, access failures 403, invalid bodies and malformed URLs 400, missing resources 404, approval conflicts 409, exceeded request limits 429 and upstream provider failures 502.

## Routes under /api/v1

Every route requires authentication. Each request uses a snapshot of its verified identity. Callers lacking the general tool grant or required agent grants receive 403 even for unknown IDs. See [permission table](permissions.md) for grants. Register matching components before using the full route set.

| Method | Path                           | Request or response                                                  |
| ------ | ------------------------------ | -------------------------------------------------------------------- |
| GET    | /health                        | Lifecycle state                                                      |
| GET    | /modules                       | Enabled module IDs                                                   |
| GET    | /agents                        | Profile IDs                                                          |
| GET    | /tools                         | Operation IDs                                                        |
| POST   | /events                        | id, type, data and optional integer version                          |
| POST   | /agents/:agentId/chat          | message, optional conversationId, approvalId and idempotencyKey      |
| POST   | /tools/:toolId/execute         | input, optional approvalId and idempotencyKey                        |
| GET    | /executions                    | Newest first. offset defaults to 0, limit defaults to 25, max is 100 |
| GET    | /executions/:executionId       | One retained record                                                  |
| GET    | /approvals                     | Sanitized review items                                               |
| POST   | /approvals/:approvalId/resolve | decision of approve or reject                                        |

New executions shift later pages because offsets count from the newest record. Compare execution IDs when reading several pages. A page shorter than its limit is the last one.

The chat endpoint accepts conversationId and fixes conversationScope to `rest` on the server. Sending a scope in the body fails validation. A concurrent request to the same remembered thread returns 409. Omit conversationId for a stateless turn.

For a keyed tool call, a matching repeated request while pending returns the same approvalId. After review, send that ID and the original key in the body alongside input. An omitted ID after approval produces HTTP 409 with APPROVAL_REQUIRED. An already claimed key produces HTTP 409 with DUPLICATE_ACTION. Check [review states](approvals.md) before retrying.

## JavaScript fetch

```js
const response = await fetch(
  "http://127.0.0.1:3030/api/v1/tools/calculator.add/execute",
  {
    method: "POST",
    headers: {
      Authorization: "Bearer " + process.env.SHELLKIT_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ input: { a: 2, b: 3 } }),
  },
);
console.log(await response.json());
```

## Python standard library

```python
import json, os, urllib.request
request = urllib.request.Request(
    "http://127.0.0.1:3030/api/v1/tools/calculator.add/execute",
    data=json.dumps({"input": {"a": 2, "b": 3}}).encode(),
    headers={"Authorization": "Bearer " + os.environ["SHELLKIT_TOKEN"],
             "Content-Type": "application/json"},
)
with urllib.request.urlopen(request, timeout=5) as response:
    print(json.load(response)["data"]["output"])
```

## Application integration

Use [the server host](../examples/api.js) as the composition root. createApi requires authenticate(header) returning a principal or undefined. The development bearer map has no rotation or expiration. Replace it for deployment. Default CORS grants no cross-origin access. Pass exact trusted origins in origins. Request bodies are limited to 64 KiB. Each IP address can send 60 requests per minute by default. The limit is checked before authentication, so failed logins and unknown routes count too. Set requestsPerMinute to a positive integer to change it. Use explicit loopback binding, a trusted TLS edge and appropriate per-user limits.

### API settings

Invalid settings fail with INVALID_CONFIGURATION before a server exists.

| Setting           | Default  | Meaning                                                                                                |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------ |
| authenticate      | Required | Receives the Authorization header and returns a verified principal or undefined                        |
| origins           | []       | Exact browser origins such as https://app.example.org, without a trailing slash. Wildcards are refused |
| requestsPerMinute | 60       | Positive integer limit per client address                                                              |
| trustedProxies    | []       | IP addresses or CIDR ranges of your own reverse proxies                                                |

Behind a reverse proxy, every client appears to come from the proxy and shares one limit until you list that proxy in trustedProxies. ShellKit then reads the client address from X-Forwarded-For. The proxy must append the real client address to that header. List only proxies you operate, because anyone else could forge the header. Requests from unlisted addresses are always limited by their own address.

Malformed URLs are refused before the limit is counted. The counters live in memory, so they reset on restart and are not shared between processes.

### Slow and disconnected clients

A client has about 30 seconds to finish sending a request. Node checks this periodically, so a slow connection can last up to a minute. Handler time is controlled separately by each tool's timeoutMs and each agent's limits.timeoutMs.

If a chat client disconnects, ShellKit cancels the agent turn so no more model calls are made. A tool already running inside that turn receives the cancellation signal. Check the provider's records if it was performing a write. Direct tool calls and events keep running after a disconnect. Stopping a write halfway would leave its result unknown, and an interrupted event could not be redelivered because its ID is already claimed.

### Shutdown

Call `await app.close()`. ShellKit refuses new work immediately with HTTP 503 and NOT_RUNNING, finishes admitted requests, sends their replies and then stops the attached runtime. Cleanup failures reject the close promise.

See [n8n HTTP Request](integration-guides/n8n.md) and [Next.js](channels.md). PHP and other clients use the same JSON and bearer contract. The events route is for authenticated publishers. Verify external webhook signatures and replay protection separately before dispatching a trusted event.
