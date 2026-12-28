# OpenAI as an AI adapter

**Design only.** A server adapter translates ShellKit's AI contract into a model request. It owns all provider-specific fields. Obtain project API access and a restricted server key permitted to use the selected model. Store it in application variables AI_API_KEY and AI_MODEL. Confirm availability, billing, supported schemas and tool capability in the [official function calling guide](https://developers.openai.com/api/docs/guides/function-calling/).

## Mapping

1. Start from the [custom AI provider example](../../examples/custom-ai-provider.js). Implement generate(prompt) from [the AI contract](../adapters.md). Map instructions separately from user and assistant messages. Keep credentials out of model settings. Supply only authorized definitions. Map dotted tool IDs to permitted provider names with a reversible lookup.
2. Translate one proposed function call to `{type:"tool",tool,input}` after parsing its JSON arguments. Reject unknown names, invalid JSON and unsupported parallel calls. Never execute inside generate.
3. On the next turn convert actual prompt.results into matching function outputs. For the Responses protocol preserve required prior response items and associate function_call_output with the provider call ID. Keep provider transcript state per invocation, for example keyed by the stable turn signal using a WeakMap. Do not mix concurrent users. Verify required reasoning items for the chosen model.
4. Normalize completed text to `{type:"final",text}`. Handle refusals, incomplete output and unsupported tools explicitly. A text-only model should have a profile with no tools. Optional retrieval runs through knowledge.search.

Conceptual registration after implementing generate is `shell.registerAdapter(defineAIProvider({ id: "model", generate }))`. Point aiProvider at model. There is no inbound webhook for this flow.

Forward cancellation, cap tokens and budget, set maxIterations and maxToolCalls, and sanitize rate-limit or transport failures. Rehearse with mockAI and [agent tests](../../tests/agents.test.js). Then run a low-cost staging turn with calculator.add, inspect the result and cost, and attempt a denied operation. Model output can still be inaccurate.
