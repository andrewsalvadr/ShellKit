# Design decisions

JavaScript ESM runs directly in Node. JSDoc gives editors hints and lets TypeScript check source and emit declarations without a build step for execution. JSON Schema checks real values crossing boundaries because editor checks disappear at runtime.

Explicit registration makes the application responsible for choosing trusted code. Restarting costs some convenience but avoids changing permissions halfway through an action. Dependency injection means the application passes in a clock or provider. Capability names let an implementation change without changing its consumers. A single owner per capability avoids registration order deciding which service handles confidential data. A missing block stops startup instead of being skipped, because an agent that silently lost a tool is harder to notice than an error. Optional requirements and optional event handlers are the explicit exceptions.

SDK helpers exist only where they check something or prevent two names from drifting apart. There is no defineAdapter or defineChannel, because registration already checks both and gives the same editor hints.

The API lives separately so an embedded scheduler needs no web server. Events let several modules respond independently. Sequential handlers are easier to debug but slow handlers delay later ones. Local records and mock providers make tests reproducible and cheap. They sacrifice durability and real service coverage. Deterministic tools calculate totals so the application can validate them and inspect their source. Model text still needs review.
