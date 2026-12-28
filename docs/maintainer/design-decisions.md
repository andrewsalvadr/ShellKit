# Design decisions

Each choice solves a problem and costs something. Knowing the cost helps you decide when to change it.

| Decision                          | Why                                                                                       | What it costs                                 |
| --------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------- |
| Plain JavaScript with JSDoc types | Runs without a build step. TypeScript still checks the source and creates types for users | JSDoc types are longer to write               |
| JSON Schema for data              | Types disappear at runtime. Schemas check real values                                     | You describe some shapes twice                |
| Explicit registration             | You can read one file and see which code is trusted                                       | A little more setup code                      |
| Restart to change blocks          | Permissions cannot change in the middle of an action                                      | No live plugin switching                      |
| Capability names                  | A provider can change without touching the module that uses it                            | One extra name to learn                       |
| One provider per capability       | Registration order never decides who receives private data                                | Combine two providers in your own adapter     |
| A missing block stops startup     | An agent that quietly lost a tool is harder to notice than an error                       | You must fix the setup first                  |
| REST in its own package           | A scheduled script needs no web server                                                    | Two packages to install                       |
| Event handlers run one by one     | Easy to follow and debug                                                                  | One slow handler delays the next              |
| Approval needs a second call      | The exact action is checked again just before it runs                                     | The caller must repeat the request            |
| Synchronous storage               | A duplicate check and its marker cannot be interrupted                                    | Network databases do not fit yet              |
| Records in memory by default      | Tests are fast and need no accounts                                                       | Data is lost on restart                       |
| Safe error codes for clients      | Private details never leave the server                                                    | You read the server's own error for the cause |

## Things ShellKit leaves out on purpose

- **defineAdapter and defineChannel.** Registration already checks both and gives the same editor hints. A helper exists only where it checks something or keeps two names in step.
- **Loading plugins by name.** Configuration can switch off code that you imported. It can never load new code.
- **Totals calculated by a model.** A tool does the arithmetic, so you can test it.
- **A distributed queue.** Version 0.1.0 is for one process. Claiming more would be dishonest without the infrastructure to support it.

## When to reconsider

Asynchronous storage comes first. It would allow PostgreSQL, approvals that survive a restart and more than one process. It changes how a duplicate key is claimed, so it needs transactions and new tests. Treat it as a new minor version.
