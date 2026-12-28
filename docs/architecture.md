# ShellKit 0.1 extension contract

The host constructs createShellKit(options), registers trusted definitions with registerModule, registerTool, registerAdapter, registerChannel and registerAgent, then calls validate(), initialize() and start(). stop() drains work and disposes resources. Rebuild to change registration. Registries, approvals, timers and duplicate protection belong to one instance.

- A module supplies id, name, version and optional requires, provides, tools, events, eventHandlers, schedules and lifecycle hooks. Requirements name a capability, may specify required methods and may be optional. Resolve dependencies before startup. Each capability has one owner. Bind concrete services through adapters or expose module operations through tools.
- Tools have a namespaced id, name, description, inputSchema, requiredPermissions, sideEffect and handler(input, context). Context exposes declared services and the effective identity. Handler results may have an outputSchema. The host calls executeTool(id, input, options).
- invokeAgent(id, message, options) supplies instructions, scoped history, filtered tool definitions and actual tool results to an AI adapter. Its generate method proposes a tool and input or returns text. All proposals go through the tool executor.
- dispatch(event, options) runs registered handlers in order. Scheduled tasks use intervalMs and a configured service principal. Both receive a limited context for subsequent work.
- options.principal is a trusted host assertion. Network clients cannot set it. Correlation IDs link work. Pending approvals require explicit resolution and a fresh call using the original identity and input.
- Channels translate verified identities and messages. The optional HTTP package calls the same public methods as JavaScript clients.

Contracts sit below SDK, adapters and core. API depends on core. Reference configurations live above these layers. No runtime plugin downloads.

## Package boundaries and dependencies

- Core imports SDK and contracts. SDK imports contracts. The optional API consumes core and contracts. HTTP and testing use contracts. Examples use SDK and contracts. Host scripts assemble these from public exports.
- Ajv checks JSON Schema and rejects invalid data before a handler runs. Only trusted developers supply schemas.
- Fastify handles HTTP routing, serialization and injection tests. Its Swagger plugin derives OpenAPI from the registered schemas. Its CORS and rate-limit plugins apply explicit browser origins and IP limits.
- ipaddr.js classifies IPv4 and IPv6 addresses, including mapped addresses, for the restricted HTTP client. Native Node HTTP, DNS, timers, UUIDs, abort signals and the test runner cover the rest.
- ESLint, its recommended JavaScript rules and globals check mistakes in Node ESM. Prettier keeps formatting consistent. TypeScript and Node type declarations check JSDoc and generate consumer declarations. There is no transpilation step for running ShellKit.

The source of truth is the public package exports and [contract definitions](../packages/contracts/src/index.js). Internal registries and generated file paths are private. Treat 0.1 as an early API and pin compatible versions. Changes to extension shapes should be reflected in schemas, JSDoc, test hosts and the changelog together.
