# Runtime storage

The default instance owns a Map, so its data disappears when the process exits. Supply `createShellKit({storage: memoryStorage()})` to use the cloning reference adapter. Never use these defaults as a confidential production audit store.

## What is stored where?

| Data                                  | Location       | After a restart with a durable adapter   | Limit                                                               |
| ------------------------------------- | -------------- | ---------------------------------------- | ------------------------------------------------------------------- |
| Completed execution history           | storage        | Kept                                     | configuration.retention, 500 by default                             |
| Completed chat turns                  | storage        | Kept                                     | maxHistoryTurns per thread. Threads are never removed automatically |
| Tool and event duplicate markers      | storage        | Kept                                     | Never removed automatically                                         |
| Approval requests and their arguments | Runtime memory | Lost. Submit the action for review again | configuration.retention finished requests                           |
| Running work, timers and chat locks   | Runtime memory | Lost. Nothing is resumed                 | Ends with the work                                                  |

Business records belong in module services, not here.

## Write a durable adapter

Run `node examples/durable-storage.js`. The [example](../examples/durable-storage.js) uses Node's built-in SQLite module to start two runtimes on one file. The second remembers the chat, the history and the used idempotency key.

An adapter has three synchronous methods.

- `get(key)` returns the saved value. Return undefined or null when there is no record.
- `set(key, value)` saves plain JSON data and returns after the write has finished.
- `delete(key)` removes a record. Removing a missing record is allowed.

Give each running host its own store. Two hosts sharing one would overwrite each other's history. ShellKit never closes your database, so close it after `await shell.stop()`.

PostgreSQL, Supabase and other network databases use asynchronous drivers. They cannot satisfy this contract directly. ShellKit refuses a method that returns a promise, because an unfinished write must not count as a completed duplicate claim. Supporting them needs a future asynchronous contract with unique claims, transactions, migrations, cleanup of old records, encryption and tested restore procedures.

## When storage fails

ShellKit reads storage once at startup. An asynchronous, unreachable or corrupted store stops the start before any module setup runs.

| Failed operation                     | Result                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| Reading or saving a duplicate marker | STORAGE_ERROR. The tool or event handler does not run                                      |
| Reading a conversation               | STORAGE_ERROR. The model is not called                                                     |
| Saving a completed chat reply        | STORAGE_ERROR. Tools used in that turn have already run. Check history before trying again |
| Saving an execution record           | The work keeps its real result. The host is told that the record was lost                  |

REST clients receive HTTP 503 for STORAGE_ERROR. The original error is in the cause property for trusted code. It can contain private paths, so do not send it to clients.

Supply onHistoryError to learn about lost history records.

```js
const shell = createShellKit({
  storage,
  onHistoryError: (error) => monitoring.alert("History not saved", error),
});
```

Without it, ShellKit prints one process warning per runtime with the code SHELLKIT_HISTORY. If your business requires a complete audit trail, use this callback to stop the runtime.

## Conversation records

Conversation records store complete user and assistant pairs with the thread key and the access they were created with: effective grants, allowed tools and knowledge collections. The runtime validates the shape and checks the thread key before using saved messages. A malformed or mismatched record raises INVALID_CONVERSATION. Investigate the provider mapping before retrying. The check detects accidental record swaps. Storage remains a trusted component.

The scoped format uses a new internal key prefix, chat-v3. Local in-memory users start fresh on restart. External stores with older chat keys should retire those records under their data retention policy. ShellKit leaves them unread because they do not record the original interface or the full access. There is no automatic migration.

The per-profile maxHistoryTurns setting bounds pairs in each thread. It does not limit the total number of threads. The configuration.history setting controls execution records separately. Disabling conversation memory does not delete pre-existing records or control an external AI service's retention.
