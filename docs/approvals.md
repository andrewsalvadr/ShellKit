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

Requests and original arguments live in this instance until discarded. Review transitions use synchronous in-process checks. No cross-process lock, persistent queue or external completion guarantee exists.
