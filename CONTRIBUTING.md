# Contributing

Use Node 22.22.2 and npm ci. Start with [a custom module](examples/custom-module.js). List a new example in the [examples guide](examples/README.md), because the smoke check requires it. Pick a stable namespaced tool ID. Document the settings, required and optional capabilities, permission checks and failure modes in the [matrix](docs/module-matrix.md). Adapters should accept narrow inputs and return plain, credential-free data.

Include a successful offline example, a denied request and a test with an optional dependency removed. Run npm run format and npm run verify. Explain contract changes in the changelog. Keep private business workflows outside this repository. Follow the [code of conduct](CODE_OF_CONDUCT.md).
