# Runtime storage

The default instance owns a Map. Supply `createShellKit({storage: memoryStorage()})` to use the cloning reference adapter. The contract requires synchronous get(key), set(key,value) and delete(key). Use one store per host. It holds bounded completed history, successful conversation turns and duplicate markers. Approval snapshots, timer handles and active locks remain runtime-local. Business records belong in module services.

A SQLite implementation could use a dedicated key/value table with parameterized statements, JSON serialization and an instance namespace. PostgreSQL, Supabase and other asynchronous drivers need an awaited contract or a local mirror with explicit synchronization and recovery. Passing promises to the current storage methods is unsupported. For durable coordination use transactions and unique claims across processes, encrypted records, migrations, TTL cleanup and tested restore procedures.

Process exit loses local data. Chat scopes and duplicate keys have no automatic eviction. History defaults to 500 entries and can be disabled or capped via configuration.history and retention. Never use these defaults as a confidential production audit store.

## Conversation records

Conversation records store complete user and assistant pairs with the thread key and sorted effective grants. The runtime validates the shape and checks the thread key before using saved messages. A malformed or mismatched record raises INVALID_CONVERSATION. Investigate the provider mapping before retrying. The check detects accidental record swaps. Storage remains a trusted component.

The scoped format uses a new internal key prefix, chat-v2. Local in-memory users start fresh on restart. External stores with older chat keys should retire those records under their data retention policy. ShellKit leaves them unread because they do not identify the original interface. There is no automatic migration.

The per-profile maxHistoryTurns setting bounds pairs in each thread. It does not limit the total number of threads. The configuration.history setting controls execution records separately. Disabling conversation memory does not delete pre-existing records or control an external AI service's retention.
