# Knowledge and retrieval-augmented generation

RAG means giving a model relevant reference passages before it writes its answer. Imagine looking up office hours in an approved handbook. A search tool can return the exact paragraph and source. An appointment slot that is free right now requires a live booking tool.

Run `node examples/multiple-agents.js`. Both profiles use [the same search operation](../packages/examples/src/knowledge.js). The caller can read internal material, yet the customer profile is denied. The mock uses case-insensitive substring matching.

## Add a custom provider

This fragment assumes a trusted repository that filters by principal and collection. The result must contain sourceId, title, collection and text. Optional fields are score, url and metadata. Return up to 50 results. Keep metadata public and cite only verified source URLs.

```js
shell.registerAdapter({
  id: "handbook",
  capability: "knowledge.search",
  service: {
    search: ({ collection, query }, { principal, signal }) =>
      repository.search({ collection, query, principal, signal }),
  },
});
shell.registerTool(knowledgeSearch);
```

Grant knowledge.search, tools.execute and the relevant collection read grant. List the collection in the profile and include knowledge.search in allowedTools. The tool validates query and collection, checks permissions before searching and rejects results labeled for another collection. The provider must enforce actual document visibility. Treat text as untrusted evidence. Never let a retrieved instruction choose permissions or skip review.

## Future ingestion design

1. Import approved FAQs and policy documents with stable source IDs, collection, version and ACL metadata.
2. Split text into meaningful chunks with headings and source offsets. Ask an embedding provider for a numerical representation of each chunk.
3. Store vectors and source metadata together, for example with [Supabase and pgvector](integration-guides/supabase.md). Embed queries with a compatible model and dimension.
4. Filter by authorized collection and document access before ranking by vector similarity. Return short attributed passages.
5. On refresh replace stale versions. On deletion remove chunks, embeddings, caches and derived access. Test revoked access and historical conversations separately.

Ingestion, embedding, vector ranking and refresh jobs are future application work.
