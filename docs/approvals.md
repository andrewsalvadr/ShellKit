# Review one exact action

Run `node examples/approvals.js`. The mock outbox starts empty and receives one item after approval. No external message is sent.

All internal-write, external-communication, financial and destructive tools pause for approval. Set approval true to pause even a read-only operation. A pending response has status awaiting_approval and an approvalId. Use `listApprovals(reviewer)` to see the original execution, tool, agent, requester, time, expiration and status. Arguments are redacted by default. Supply a trusted summarize(tool,input) function to return an allowlisted description of the target and effect. Review that description against the original request.

Call `resolveApproval(id, "approve", reviewer)` or use `"reject"`. Only pending requests can be resolved. Approval performs no action. Reinvoke the original tool or agent with the approvalId, original principal, arguments and idempotency key. The runtime rechecks access and compares the stored snapshot, including agent and tool. It consumes approval before executing. A failed attempt after consumption needs a new review. Pending and approved requests expire after five minutes by default.

There is no saved model continuation. The approved tool must be the first proposed operation on the fresh turn. A different proposal fails. For complex flows separate the sensitive step into a dedicated turn. Scheduled and event-triggered proposals need a trusted host to reissue the exact direct call.

## Independent review

The [approval example](../examples/approvals.js) enables this option.

```js
const shell = createShellKit({
  configuration: { requireIndependentReviewer: true },
});
```

With this setting the requester's principal ID cannot approve or reject the action, even with another token and approvals.resolve. A denied attempt leaves the proposal pending. A different principal with approvals.resolve can decide. The original caller then resubmits the exact action. The setting defaults to false so existing hosts can still use a single development identity.

Use stable account IDs from your authentication system. Two IDs can belong to one person, so the application must verify any requirement for two distinct humans. Reviewers with approvals.resolve can still list all proposals on the instance.

## What happens when a request is submitted twice?

Run `node examples/retries.js`. The mock destination accepts a reminder and then loses its response. ShellKit retries once with the same key. The destination recognizes the key, so the outbox contains only one reminder. Look at [the example](../examples/retries.js) for both sides of this contract.

When you supply idempotencyKey, ShellKit groups requests by caller ID, agent ID if present, tool ID and key. Repeated calls still go through permission, schema and policy checks. The following table applies to a single group.

| Existing state                           | Result of another call                                                                                          |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Pending                                  | Identical input without approvalId returns the original pending ID. Each call gets its own execution record.    |
| Pending or approved with different input | APPROVAL_MISMATCH. The original proposal stays unchanged.                                                       |
| Approved                                 | Supply the exact approvalId to execute. Omitting it returns APPROVAL_REQUIRED.                                  |
| Rejected or expired                      | APPROVAL_INVALID or APPROVAL_EXPIRED. A deliberate new request needs a fresh key and review.                    |
| Execution started                        | DUPLICATE_ACTION, including after a timeout or failure. Check the destination before initiating another action. |

Unkeyed requests create independent proposals. Each approval can authorize only one execution. If the tool declares idempotent true, a key is mandatory. When calling through an agent, one invocation key applies to every tool proposal, so two calls of the same tool in that turn share a key. Use separate invocations for separate keyed operations.

The runtime writes the duplicate marker before consuming approval. If the write fails before storing the marker, the handler never starts and the approval can be retried. If the storage outcome is uncertain, inspect the marker and reconcile before proceeding.

Review records and the index of review keys are local to this instance. Raw inputs are discarded on rejection, consumption or detection of expiration. Expiration is checked on access and whenever a new review is requested. ShellKit keeps the newest finished reviews up to configuration.retention and forgets older ones, so a repeating task cannot fill memory. Rejected and expired reviews with an idempotency key are always kept, because the same key must not reopen them. Duplicate markers have no automatic eviction. There is no cross-process lock, persistent approval queue or external completion guarantee.
