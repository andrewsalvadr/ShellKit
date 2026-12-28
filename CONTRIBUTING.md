# Contributing

Thanks for helping. Small, focused changes are the easiest to review.

1. Run `nvm use` and `npm ci`.
2. Read the [architecture](docs/architecture.md) and the [module matrix](docs/module-matrix.md).
3. Make one change and add an offline test for it.
4. Run `npm run format` and `npm run verify`.
5. Add a line to the [changelog](CHANGELOG.md) if users will notice the change.

## What a new block needs

Start with [a custom module](examples/custom-module.js). List a new example in the [examples guide](examples/README.md), because the smoke check requires it. Pick a stable namespaced tool ID. Document the settings, required and optional capabilities, permission checks and failure modes in the [matrix](docs/module-matrix.md). Adapters should accept narrow inputs and return plain, credential-free data.

Include a successful offline example, a denied request and a test with an optional dependency removed. Say in the changelog when a change can break existing code. Keep private business workflows outside this repository. Follow the [code of conduct](CODE_OF_CONDUCT.md).
