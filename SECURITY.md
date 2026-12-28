# Security and responsible reporting

Please use GitHub private vulnerability reporting if enabled. Otherwise request a private contact from a maintainer without posting reproduction details. Include affected version, minimum configuration, impact and a reproduction with fake data. Keep live tokens and confidential records out of reports.

## Trust boundary

- All installed extensions execute as trusted Node code. Review dependencies and never import a filename from a request. The limited dependency object helps prevent accidents. It provides no sandbox.
- Authenticate at the edge. Construct principals server-side. Grant the minimum permissions for each tool, event and profile. The reference bearer map is for local development. List only reverse proxies you operate in trustedProxies. Use TLS, credential rotation, resource policies and a verified identity provider for real users.
- Treat model output, knowledge passages, webhooks and API responses as untrusted. Use closed schemas, review output fields and verify source collection access in both the tool and storage. Keep secrets inside server-side adapter closures. An error's cause can contain private details, so keep it in trusted logs. Never put them in prompts, schemas, IDs, logs or user-visible errors.
- Restrict egress to known services. The HTTP helper fixes paths, blocks redirects and checks destination addresses. Use network controls too. Keep allowPrivate off outside deliberately trusted environments. Verify provider signatures against original request bytes before normalizing a webhook. Enforce replay windows and deduplicate deliveries.
- Every write needs approval. Enable configuration.requireIndependentReviewer to prohibit requests and decisions by the same principal ID. This is opt-in. Enforce distinct human identities in your authentication system. Summaries must describe safe parameters clearly enough for a human to decide. Never approve a fully redacted action blindly. Use verified receipts for external effects.
- History excludes request and response bodies. Identifiers and custom error codes must be non-sensitive. Conversation text, unredacted pending arguments, duplicate keys and tool data can still live in process memory. Restrict access and establish retention and deletion policies.

## Scope

0.1.0 is an early single-instance release. It provides no enterprise tenant isolation, persistent approvals, distributed locking, exactly-once delivery or automatic recovery. Local records grow with new conversations and unique keys. A host can supply durable synchronous storage, but approvals stay in memory. Isolate demo data, bound workloads, use mock destinations and restrict model spend. Before handling confidential business data, add application authentication, durable transactional storage, operational monitoring, backups, independent review, lifecycle controls and tests against the actual services.
