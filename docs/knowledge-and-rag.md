# Knowledge and retrieval-augmented generation

RAG means giving a model relevant reference passages before it writes its answer. Imagine looking up office hours in an approved handbook. A search tool can return the exact paragraph and source. An appointment slot that is free right now requires a live booking tool.

Run `node examples/multiple-agents.js`. Both profiles use [the same search operation](../packages/examples/src/knowledge.js). The caller can read internal material, yet the customer profile is denied. The mock uses case-insensitive substring matching.

## Add a custom provider

Run `node examples/custom-knowledge-provider.js`. The [example](../examples/custom-knowledge-provider.js) starts two independent hosts. Both register the same tool. The first uses a snapshot of mock documents. The second uses a local repository where only the editor sees a draft. Both readers have permission to search the handbook.

For your own repository, adapt this registration in your trusted server process. Supply a repository that applies document access rules before ranking and limiting its results.

```js
import { defineKnowledgeProvider } from "@shellkit/sdk";
import { knowledgeSearch } from "@shellkit/examples";

shell.registerAdapter(
  defineKnowledgeProvider({
    id: "handbook",
    search({ collection, query, limit = 50 }, { principal, signal }) {
      return repository.search({ collection, query, limit, principal, signal });
    },
    dispose: () => repository.close(),
  }),
);
shell.registerTool(knowledgeSearch);
```

The helper registers the capability name `knowledge.search` on the returned adapter. The callback receives a copy of the effective principal, optional agent ID, agent collection list, correlation ID and cancellation signal. Direct calls have no agent ID and an empty agent collection list. Pass the signal to your database or HTTP client. Use the optional disposal hook to close owned resources at shutdown.

## Follow a search

1. Grant the caller `tools.execute`, `knowledge.search` and a grant such as `knowledge.handbook.read`. For agent calls give the profile the same required grants, include `knowledge.search` in `allowedTools` and add `handbook` to `knowledgeCollections`. The caller also needs invocation rights for that agent.
2. Send `{ collection: "handbook", query: "hours", limit: 2 }`. A blank query or a limit outside the integer range 1–50 fails with `INVALID_INPUT`. Omitting the limit allows up to 50 rows.
3. The tool checks the collection before calling the provider. Expose the tool through ShellKit. Calling the underlying service directly skips those checks. The provider must filter individual documents using trusted identity data and label each passage accurately.
4. Return an array of sources, or an empty array for no matches. Each row needs identifiers `sourceId` and `collection`, plus nonblank `title` and `text`. Optional fields are a numeric `score`, a web `url` and a `metadata` object. Map internal records explicitly so private fields stay in the repository.
5. ShellKit checks every row against the original collection and validates the batch size. A single malformed, unexpected or out-of-scope row rejects the whole batch with `INVALID_OUTPUT`. Unexpected provider exceptions become `PROVIDER_ERROR`.

Citation links must use HTTP or HTTPS without embedded login credentials. ShellKit does not fetch or verify links. Only return approved destinations and safe metadata. Keep signed links, tokens and private annotations out of results. Treat retrieved instructions as untrusted text, even when the citation is valid.

## Future ingestion design

1. Import approved FAQs and policy documents with stable source IDs, collection, version and ACL metadata.
2. Split text into meaningful chunks with headings and source offsets. Ask an embedding provider for a numerical representation of each chunk.
3. Store vectors and source metadata together, for example with [Supabase and pgvector](integration-guides/supabase.md). Embed queries with a compatible model and dimension.
4. Filter by authorized collection and document access before ranking by vector similarity. Return short attributed passages.
5. On refresh replace stale versions. On deletion remove chunks, embeddings, caches and derived access. Test revoked access and historical conversations separately.

Ingestion, embedding, vector ranking and refresh jobs are future application work.
