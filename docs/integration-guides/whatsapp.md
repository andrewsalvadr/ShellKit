# WhatsApp Business

**Status: documentation only.** Read the [shared rules](README.md) first.

| Question           | Answer                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| What does it do?   | Lets a business exchange messages with customers through Meta                                             |
| Where does it fit? | Between a customer conversation and one agent                                                             |
| Extension type     | A channel. Use a messaging.send adapter for messages that nobody asked for                                |
| You need           | A Meta app, a WhatsApp business account, a test number and approved recipients                            |
| Permissions        | whatsapp_business_messaging for messages. whatsapp_business_management for templates and account settings |
| Environment        | WHATSAPP_TOKEN and WHATSAPP_APP_SECRET                                                                    |

Start with the official [platform overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform) and [permissions page](https://developers.facebook.com/documentation/business-messaging/whatsapp/permissions).

## Map the message

| ShellKit field | Take it from                                        |
| -------------- | --------------------------------------------------- |
| externalId     | The verified sender number, as digits only          |
| conversationId | Your business number ID and the sender together     |
| message        | The text. Handle delivery status updates separately |
| agentId        | A fixed value in your code                          |

The reply contains `text`, or `status: "awaiting_approval"`.

## Register it

```js
shell.registerChannel({
  id: "whatsapp",
  identify: (externalId) => customers.get(externalId),
  setup: (receive) => whatsappServer.onText(receive),
  dispose: () => whatsappServer.close(),
});
```

`whatsappServer` is your own code. Start from [custom-channel.js](../../examples/custom-channel.js).

## Webhook details

- **Setup.** Meta sends a GET request to your [endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint). Compare hub.verify_token with a value you chose, then answer with hub.challenge.
- **Signature.** Each delivery has an X-Hub-Signature-256 header. It is an HMAC-SHA256 of the raw body, made with your app secret.
- **Repeats.** Meta repeats failed deliveries for up to seven days and duplicates are possible. Remember each message ID.

## When you may write to a customer

These are [platform rules](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages), not ShellKit rules. Check the current version for your account.

- The customer must have opted in.
- A message from the customer opens a 24-hour window. Free text is allowed only inside it.
- Outside the window you need a template that Meta has approved.

Keep a tool that starts a conversation behind approval. Check consent in your own code, even when a model or a reviewer asks for the message.

## Errors

Treat a rate limit as PROVIDER_ERROR and wait. Treat an expired token, missing consent or a refused template as PROVIDER_REJECTED. A successful send request does not prove delivery. The later status webhook does.

## Test it

1. Send made-up messages through your channel with mockAI.
2. With the test number, check one reply, an unknown sender and a wrong signature.
3. Try to send free text after the window has closed and confirm that your code stops it.

## Limitations

ShellKit does not include account setup, templates, consent records or delivery tracking. A reply that is still being prepared is lost if the process stops.
