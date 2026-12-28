# Connect an existing company API

**Implemented and runnable locally.** Run `node examples/existing-business-api.js` from the repository root. Open [the complete source](../../examples/existing-business-api.js) beside this guide. No live credentials or dashboard are required.

```text
Direct caller -----------+
                         v
Mock analyst -> company.revenue tool -> revenue.read -> fixed GET /revenue
                         ^                                  |
                         +---- { cents: 12500, currency: "USD" }
```

The company remains responsible for its own data. ShellKit authorizes access and checks the returned structure. The AI never chooses the destination.

## Follow the connections

1. The host creates a temporary mock company HTTP server bound to 127.0.0.1 on an OS-selected port. The fixture accepts a single GET with period=today and a per-run random bearer token. The fixture is the source of the amount.
2. Define `fields({period:{const:"today"}})`. This rejects unknown keys, arbitrary date strings and caller-supplied URLs. For a real reporting period enforce range and account ownership too.
3. Create httpService once with baseURL, token and a named endpoint. Path and method are hardcoded by the application. Only the parameter values travel from the model.
4. Register the service as revenue.read. The finance module declares that capability. A different service implementing the same request method can replace it without changing the core.
5. Declare company.revenue with a description, read-only classification and revenue.read permission. The identical capability and permission spelling is a host convention. One checks availability and the other checks access.
6. The handler calls `ctx.dependencies["revenue.read"].request("today", input, ctx.signal)`. Forward the signal to cancel outstanding work. The output schema accepts integer cents and the expected currency. Reject missing data instead of guessing zero.
7. Register the module, mock provider and analyst. Only company.revenue appears in allowedTools. Both the profile and caller need tools.execute and revenue.read. The caller also needs agents.invoke and agents.analyst.
8. Start the runtime. A guest without revenue.read gets PERMISSION_DENIED and an extra url argument gets INVALID_INPUT. The fixture counts its requests to prove that neither call reached the company. An authorized direct call then returns the exact fixture response.
9. Invoke the analyst. Its first proposal selects the registered tool and its second turn serializes the actual result. The host compares both values and checks history with executions.read.
10. The finally block closes the runtime and server. No long-lived port or credential remains.

Expected output includes 12500 cents, USD and two company requests. History holds five records: a denied call, an invalid call, the direct call, the agent's nested call and the agent turn. The agent and its nested call share a correlation ID. The other calls are independent.

## Move to your company

Conceptual replacement for the fixture binding. Confirm the actual read-only route, schema, access scope and credential type with the API owner. The path here belongs to the example. Use a server process and a scoped credential.

```js
const { COMPANY_ORIGIN, COMPANY_TOKEN } = process.env;
if (!COMPANY_ORIGIN || !COMPANY_TOKEN)
  throw Error("Missing company configuration");
const service = httpService({
  baseURL: COMPANY_ORIGIN,
  token: COMPANY_TOKEN,
  timeoutMs: 4000,
  endpoints: {
    today: { path: "/revenue", method: "GET", schema },
  },
});
shell.registerAdapter({ id: "company", capability: "revenue.read", service });
```

This reference client supports a bare HTTPS origin, fixed simple paths, scalar GET parameters and JSON POST bodies. It supports bearer authentication. For OAuth refresh, signing, pagination, multiple currencies or provider-specific error codes, build a dedicated adapter. Keep secrets in closures and project only the business fields you intend to expose.

## Safety checks and limitations

- The helper blocks non-public IP ranges by default, checks DNS results at socket lookup, accepts IPv4 DNS addresses and numeric public IPv6 literals, disables redirect following and limits responses to one MiB. Paths allow letters, digits, slash, underscore, hyphen and dots inside names such as calculator.add. Standalone dot segments and encoded paths are rejected. Local plaintext requires an explicit trusted loopback literal and allowPrivate. That flag also permits private HTTPS destinations. Never let a caller set it. Apply an egress firewall and review the [OWASP SSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
- No headers are returned. Common secret fields are stripped and reflected bearer values rejected. This cannot identify every sensitive business field. Use a closed output schema and an explicit projection. Tests cover redirects, secret echoes and disallowed destinations.
- Every failure has a code that tells you whether trying again can help. See the table below. Reconcile ambiguous writes externally. No webhook is needed for this read. For inbound changes verify the sender before publishing an event.
- Supply a nonempty token or omit it for an API without authentication. A blank value fails at startup instead of sending requests without credentials.
- Before going live, compare a known account and date to its existing dashboard, attempt an unauthorized account, simulate expired credentials and confirm history contains no payload. Exercise direct access first and add the agent only after it passes.

## What the adapter can and cannot guarantee

The adapter controls which request leaves your server. It cannot control what the company does with it.

- **Trusted configuration.** baseURL, endpoints and allowPrivate come from your own code. The adapter cannot detect that you allowed the wrong company or an endpoint that does more than its name suggests.
- **Cancellation and timeouts.** Both close the connection. The company may still finish the work, so an interrupted write has an unknown outcome.
- **Duplicate writes.** The adapter adds no idempotency header. If the company supports a duplicate key, include it in the endpoint schema and copy ctx.idempotencyKey into the request body. Without that support, do not enable retries on a write.
- **Network path.** The destination check covers the address ShellKit connects to. It cannot see a proxy, load balancer or redirect inside the company's network.
- **Returned data.** Removing common secret fields is a safety net. The tool's outputSchema decides what callers and models can see.

## What each failure means

| Company API behavior                                     | Code               | Retried by a tool with retries |
| -------------------------------------------------------- | ------------------ | ------------------------------ |
| Connection failure, 408, 425, 429 or any 5xx             | PROVIDER_ERROR     | Yes                            |
| Redirect or any other 4xx                                | PROVIDER_REJECTED  | No                             |
| 2xx with invalid JSON, a reflected token or over one MiB | INVALID_OUTPUT     | No                             |
| Hostname resolves to a private address                   | DESTINATION_DENIED | No                             |
| No complete answer before timeoutMs                      | EXECUTION_TIMEOUT  | No                             |

A 2xx response with no body, such as 204, succeeds and returns null. Allow null in the outputSchema of a tool that calls such an endpoint. An invalid body on a 2xx response usually means the company already processed the request, so check its records before sending a write again.
