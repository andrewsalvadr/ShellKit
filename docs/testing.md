# Testing

Use `npm ci` from the repository root on the version in .nvmrc. Run `npm run verify` before submitting changes. There is no external API dependency in the test suite.

| Command               | What it checks                                                                                        |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| npm run lint          | ESLint recommended rules                                                                              |
| npm run format:check  | Prettier formatting                                                                                   |
| npm run check         | TypeScript checking JavaScript and examples                                                           |
| npm run types         | Declaration emission, workspace staging and strict TypeScript imports                                 |
| npm test              | Node tests with fake timers and local servers, plus links, code samples and error codes in the guides |
| npm run smoke         | Every example, including the REST server on a free port, and the README code                          |
| npm run test:packages | Temporary offline installation, JavaScript and TypeScript clients, live local HTTP                    |

Use `node --test tests/agents.test.js` to isolate orchestration. For timer tests advance manualClock or Node mock timers. For new integrations use local fixtures and assert the upstream method, body and credentials without printing them.

`tests/developer-experience.test.js` makes common beginner mistakes and checks that each message names the fix. `tests/modularity.test.js` removes, switches off and replaces blocks. `tests/boundaries.test.js` fails if a package imports a higher layer, a private path or an undeclared dependency.

## Check the packages as a consumer

Run `npm run types` and then `npm run test:packages` after the initial `npm ci`. The package check packs every workspace into a temporary directory. It copies the locked dependency versions into a separate installation and replaces workspace links with the local archives. The repository lockfile stays untouched. The check needs the npm cache populated by the initial installation.

The temporary project runs the JavaScript quick start, compiles the strict TypeScript client, then runs that client against a loopback Fastify server on an OS-selected port. It verifies a missing token returns 401, compares a direct tool result with the authenticated HTTP response, and checks shutdown. The script removes the temporary project on exit. No packages are published.

## Manual portability checklist

1. Run npm start. Expect a greeting without environment configuration.
2. Run the [module checks](module-matrix.md). Compare the two enabled module lists.
3. Run the company API example. Expect a denied call, an invalid call and two successful reads with identical amounts, but only two company requests.
4. Run the approvals example. Expect a pending proposal followed by one mock delivery.
5. Run the [REST example](api-reference.md) with an omitted bearer header. Expect 401.

If module resolution fails, run npm ci at the root. If declaration imports fail, run npm run types. EPERM during loopback tests means the environment must allow a temporary local listener. See [troubleshooting](troubleshooting.md) for other problems.
