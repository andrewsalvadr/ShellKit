# Supabase storage and retrieval

**Design only.** A project can provide PostgreSQL business data or knowledge search. Start with a private staging database and a least-privilege role. Store DATABASE_URL on the server. Never put privileged credentials in model context or a browser. Verify [row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security) with the exact deployed role. Some privileged roles bypass policies.

For business records implement an asynchronous list() scoped to one authorized dataset and bind `shell.registerAdapter({id:"database",capability:"records.read",service})`. For per-user data build a dedicated tool passing context.principal to a parameterized query. Return only approved fields. Validate principal-to-account mapping in the host and enforce database policies. Keep business tables separate from runtime records.

For knowledge implement search(input,context) and register the knowledge.search capability. Use [vector columns](https://supabase.com/docs/guides/ai/vector-columns) with source IDs, access metadata and matching embedding dimensions. Filter authorized rows before ranking. Follow [retrieval and deletion](../knowledge-and-rag.md).

Runtime storage currently needs synchronous get, set and delete. A direct asynchronous Supabase client cannot satisfy that interface. Plan an asynchronous storage revision with transactional claims, unique keys, migrations and recovery. See [storage](../storage.md).

Use memoryStorage, mockKnowledge and the two reporting fixtures first. Then test two isolated accounts in staging, revoked access, document deletion and query timeout. Return normalized errors and roll back failed writes. No webhook is needed for reads. Verify any later change notifications separately.
