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

Use [defineKnowledgeProvider](knowledge-and-rag.md) for a typed search callback with identity and cancellation context. The reference tool checks collection access and validates returned sources.

A service is intentionally narrow. Restrict workflow names, message destinations and API paths inside the service. Validate both directions. Reject unsupported features explicitly. Convert a temporary provider failure to ShellKitError with code PROVIDER_ERROR. Use PROVIDER_REJECTED for a permanent refusal such as an expired credential. Configured tools retry only PROVIDER_ERROR. Do not return raw SDK objects or include headers in thrown messages.

For a replacement, keep capability and service methods unchanged. Swap the object at registration. See [two reporting providers](../examples/event-driven.js) and [a custom AI implementation](../examples/multiple-agents.js). Public exports form the 0.1 contract. Provider features and future durable storage are evolving. Import only package roots.
