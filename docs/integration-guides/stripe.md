# Stripe payment events

**Design only.** Use a separate test environment, scoped read access if lookups are needed, STRIPE_TEST_KEY and a distinct STRIPE_WEBHOOK_SECRET on the server. Confirm the selected event types, API version and endpoint signing procedure in [Stripe's webhook guide](https://docs.stripe.com/webhooks). A webhook listener does not need authority to issue refunds.

A boundary adapter verifies raw body, signature and timestamp with the endpoint secret before JSON normalization. Reject invalid deliveries. Map confirmed payments and refunds to application-defined payment.received and payment.refunded events with stable provider IDs, integer minor units and currency. Verify status and account. Handle partial refunds and out-of-order delivery in the business repository.

Register a trusted manifest with `shell.registerModule(payments)` declaring those schemas and handlers. Dispatch with a server-owned principal limited to events.publish and the relevant event grants. Use an atomic persistent event claim and business uniqueness checks before updating totals. Local duplicate protection resets on restart. Acknowledge only after a safe handoff and reconcile failed deliveries.

Run the reporting event fixture with synthetic data first. Then in test mode send a signed event, repeat it, submit malformed input and verify a refund updates the intended record once. No financial operation or production webhook endpoint ships here.
