# Verification and troubleshooting

Use `npm ci` from the repository root on the version in .nvmrc. Run `npm run verify` before submitting changes. There is no external API dependency in the test suite.

| Command                         | What it checks                                                        |
| ------------------------------- | --------------------------------------------------------------------- |
| npm run lint                    | ESLint recommended rules                                              |
| npm run format:check            | Prettier formatting                                                   |
| npm run check                   | TypeScript checking JavaScript and examples                           |
| npm run types                   | Declaration emission, workspace staging and strict TypeScript imports |
| npm test                        | Node tests including Fastify injection, fake timers and loopback      |
| npm run smoke                   | Runnable examples and local Markdown paths                            |
| npm pack --workspaces --dry-run | Workspace package contents                                            |

Use `node --test tests/agents.test.js` to isolate orchestration. For timer tests advance manualClock or Node mock timers. For new integrations use local fixtures and assert the upstream method, body and credentials without printing them.

## Manual portability checklist

1. Run npm start. Expect a greeting without environment configuration.
2. Run the [module checks](module-matrix.md). Compare the two enabled module lists.
3. Run the company API example. Expect one agent and two tool records with identical amounts.
4. Run the approvals example. Expect a pending proposal followed by one mock delivery.
5. Run the [REST example](api-reference.md) with an omitted bearer header. Expect 401.

If module resolution fails, run npm ci at the root. If declaration imports fail, run npm run types. EPERM during loopback tests means the environment must allow a temporary local listener. Check [error codes](error-handling.md) for runtime failures.
