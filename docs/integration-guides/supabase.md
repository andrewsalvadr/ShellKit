# Supabase

**Status: documentation only.** Read the [shared rules](README.md) first.

| Question           | Answer                                                          |
| ------------------ | --------------------------------------------------------------- |
| What does it do?   | Hosts a PostgreSQL database with access rules and vector search |
| Where does it fit? | Business data for tools, or passages for knowledge search       |
| Extension type     | An adapter such as records.read, or defineKnowledgeProvider     |
| You need           | A Supabase project, and a second one for testing                |
| Access             | A database role that can read only the tables it needs          |
| Environment        | DATABASE_URL                                                    |

## Business data

Declare a service with the method your module needs. The reporting module needs `list()`.

```js
shell.registerAdapter({
  id: "supabase",
  capability: "records.read",
  service: { list: () => database.readApprovedRecords() },
});
```

`database` is your own wrapper around a PostgreSQL client. Use parameterized queries and return only the columns a caller may see. For data that belongs to one user, pass `context.principal.id` from the tool into the query.

## Knowledge search

Store each passage with its source ID, collection, access rule and a [vector column](https://supabase.com/docs/guides/ai/vector-columns). The size of the vector must match the embedding model. Filter by collection and access before ranking by similarity. Return the source shape described in [knowledge and retrieval](../knowledge-and-rag.md).

## Access rules

[Row level security](https://supabase.com/docs/guides/database/postgres/row-level-security) limits rows inside the database. Test it with the exact role your server uses, because some roles bypass it.

If you use the Supabase HTTP API instead of a database connection, read the [API key guide](https://supabase.com/docs/guides/api/api-keys). Supabase is replacing the older anon and service_role keys in early 2027. Secret keys and the service_role key bypass row level security, so they belong only on a server.

No webhook is needed for reading.

## Errors

A lost connection or a timeout is PROVIDER_ERROR. A refused login or a missing permission is PROVIDER_REJECTED. Do not pass the database message to the caller, because it can name tables and hosts.

## Test it

1. Use the mock records in [event-driven.js](../../examples/event-driven.js) and mockKnowledge.
2. In the test project, check two accounts that must not see each other's rows.
3. Remove access from one account, delete a document and search again.

## Limitations

ShellKit's own [storage](../storage.md) needs synchronous methods, so Supabase cannot hold chat history or duplicate keys in this release. Creating embeddings and splitting documents is your application's work.
