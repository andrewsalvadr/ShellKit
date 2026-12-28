# Stripe

**Status: documentation only.** Read the [shared rules](README.md) first.

| Question           | Answer                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------- |
| What does it do?   | Processes payments and reports them as signed webhook events                                  |
| Where does it fit? | Your server receives the event and dispatches a business event                                |
| Extension type     | A module that declares payment.received and payment.refunded                                  |
| You need           | A Stripe account and its test environment                                                     |
| Access             | A signing secret for the webhook. Add a restricted read-only key only if you look up payments |
| Environment        | STRIPE_WEBHOOK_SECRET and optionally STRIPE_TEST_KEY                                          |

## Choose the events

Pick the Stripe events in your webhook settings and confirm them for your payment flow. For refunds, Stripe recommends listening to [refund.created](https://docs.stripe.com/refunds). A payment can be refunded more than once and only in part.

| Input from Stripe                                     | Event you dispatch                     |
| ----------------------------------------------------- | -------------------------------------- |
| Event ID                                              | `id`                                   |
| Your chosen payment event                             | `type: "payment.received"`             |
| Amount in the smallest currency unit and the currency | `data: { paymentId, cents, currency }` |

Confirm the field names for your Stripe API version. Copy only the fields your schema allows.

## Verify and dispatch

This conceptual handler runs in your own HTTP server. `rawBody` is the untouched request body.

```js
const incoming = stripe.webhooks.constructEvent(
  rawBody,
  request.headers["stripe-signature"],
  process.env.STRIPE_WEBHOOK_SECRET,
);
await shell.dispatch(
  { id: incoming.id, type: "payment.received", data: toPayment(incoming) },
  { principal: paymentPublisher },
);
```

constructEvent throws when the signature is wrong or the timestamp is too old. `toPayment` is your own mapping. The publisher needs events.publish and events.payment.received. Tools called by a handler run with that same principal, so add only the grants those tools need.

Read the official [webhook guide](https://docs.stripe.com/webhooks). It explains three facts that affect your design:

- Stripe repeats failed deliveries for up to three days in live mode.
- Events can arrive twice and out of order.
- Your endpoint should answer before doing slow work.

## Errors

Return a 4xx for a bad signature. Save a valid event before you answer with a 2xx. If a handler fails after that, repair it from your saved copy, because ShellKit treats a second delivery as a duplicate.

## Test it

1. Dispatch a made-up payment event to your module without Stripe.
2. In the test environment, send a signed event, send it again and change one byte of the body.
3. Refund part of a test payment and check that your total changes once.

## Limitations

ShellKit ships no payment module, refund tool or webhook server. Its duplicate protection is local to one process. A financial tool always waits for approval, but approval does not replace Stripe's own records.
