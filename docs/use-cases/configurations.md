# Four future hosts

These are conceptual configurations. The public examples supply reusable patterns and mock data only.

| Host             | Trigger                          | Required services                                                         | Boundary to test                                                                |
| ---------------- | -------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Marketing agency | Daily interval or owner question | ad spend and attributed revenue readers, deterministic ROAS and reporting | Define attribution period and zero-spend behavior before exposing totals        |
| Dental clinic    | Verified customer message        | Public FAQ collection, appointment lookup and reviewed booking tool       | Keep clinical records out of public retrieval and require explicit confirmation |
| E-commerce       | Signed payment event             | Orders, payment reconciliation, inventory API and customer assistant      | Protect order ownership and deduplicate payment events                          |
| Small office     | Incoming document or timer       | Document reader, task store, email draft and delivery services            | Review external recipients and filter document content                          |

Start with one trigger and a read-only tool. Add event and agent access independently. Use the [portability matrix](../module-matrix.md) to identify every host dependency.
