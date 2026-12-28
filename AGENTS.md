# Working on ShellKit

Use Node from .nvmrc. Read docs/architecture.md and docs/module-matrix.md before changing an extension. Keep source ESM JavaScript with JSDoc, explicit registration and public imports. Preserve the distinction between verified host identity and model proposals. Add a small offline host test for every new capability. Run npm run verify. Never commit credentials, generated dist files or private demo configuration.
