# Adapter contracts · 0.1.0

Bind a trusted object with `shell.registerAdapter({id, capability, service, dispose})`. Dispose is optional. One capability has one owner. Use different capability names for distinct AI instances and point aiProvider at the adapter ID. These shapes are exported as types from [contracts](../packages/contracts/src/index.js).

| Interface  | Call                                                         | Return                                          |
| ---------- | ------------------------------------------------------------ | ----------------------------------------------- |
| AI         | generate({instructions,messages,tools,results,model,signal}) | {type:"final",text} or {type:"tool",tool,input} |
| Knowledge  | search({collection,query,limit?},context)                    | Array of Source objects                         |
| Messaging  | send(destination,text,context)                               | Promise of {sent:boolean}                       |
| Automation | run(action,input,context)                                    | Promise of normalized data                      |
| HTTP       | request(endpoint,input,signal)                               | Promise of JSON data                            |
| Storage    | get, set, delete                                             | Synchronous values, injected at creation        |

## Add an AI provider

Run `node examples/custom-ai-provider.js`. The [example](../examples/custom-ai-provider.js) translates the format of a small local model server and then swaps it for a mock.

```js
import { defineAIProvider } from "@shellkit/sdk";

shell.registerAdapter(
  defineAIProvider({
    id: "company-model",
    async generate({ instructions, messages, tools, results, signal }) {
      const reply = await callYourModel({ instructions, messages, signal });
      return { type: "final", text: reply.text };
    },
  }),
);
```

This fragment is conceptual because callYourModel is yours to write. Set aiProvider to `company-model` on each agent that should use it. The helper checks the definition, completes the parameters in your editor and names the capability `ai.company-model` for you.

To request a tool, return `{ type: "tool", tool, input }`. Never run the tool inside generate. ShellKit checks the proposal, runs it and calls generate again with the output in results. A thrown error or an unknown reply shape becomes PROVIDER_ERROR. Read its message and cause in your own process to see what went wrong.

## Which helper do I need?

| You are writing                | Use                                   | Why                                                                           |
| ------------------------------ | ------------------------------------- | ----------------------------------------------------------------------------- |
| Tool, module or agent          | defineTool, defineModule, defineAgent | Checks the definition where you wrote it                                      |
| AI provider                    | defineAIProvider                      | Keeps the capability name and the agent's aiProvider in step                  |
| Knowledge provider             | defineKnowledgeProvider               | Passes only identity and cancellation data to your search                     |
| Any other adapter or a channel | registerAdapter or registerChannel    | Registration already checks and completes them, so a helper would add nothing |

## Rules for every adapter

Use [defineKnowledgeProvider](knowledge-and-rag.md) for a typed search callback with identity and cancellation context. The reference tool checks collection access and validates returned sources.

A service is intentionally narrow. Restrict workflow names, message destinations and API paths inside the service. Validate both directions. Reject unsupported features explicitly. Convert a temporary provider failure to ShellKitError with code PROVIDER_ERROR. Use PROVIDER_REJECTED for a permanent refusal such as an expired credential. Configured tools retry only PROVIDER_ERROR. Do not return raw SDK objects or include headers in thrown messages.

For a replacement, keep capability and service methods unchanged. Swap the object at registration. See [two reporting providers](../examples/event-driven.js).

## Contract version

The types and rules that extensions rely on live in @shellkit/contracts. Its contractVersion export is the version of that contract. All seven packages always carry the same version, and a test checks this. Install them together and never mix versions.

Before 1.0, a new minor version such as 0.2.0 may change the contract. A patch version such as 0.1.1 should not. The [changelog](../CHANGELOG.md) lists changes that need your attention. A module's own version field describes your module and is not compared with the contract.

Import only package roots such as `@shellkit/core`. Files below them can move at any time.
