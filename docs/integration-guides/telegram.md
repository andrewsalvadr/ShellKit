# Telegram

**Status: documentation only.** Read the [shared rules](README.md) first.

| Question           | Answer                                                                     |
| ------------------ | -------------------------------------------------------------------------- |
| What does it do?   | Delivers chat messages to a bot and sends its replies                      |
| Where does it fit? | Between a Telegram chat and one agent                                      |
| Extension type     | A channel. Use a messaging.send adapter for messages that nobody asked for |
| You need           | A separate test bot and its token                                          |
| Access             | Telegram bot tokens have no scopes. Limit which chats your code accepts    |
| Environment        | TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET                             |

All details are in the official [Bot API](https://core.telegram.org/bots/api).

## Map the message

| ShellKit field | Take it from                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| externalId     | The numeric sender ID as text, never the display name                                                        |
| conversationId | The chat ID as text. Replace the minus sign of a group ID, because ShellKit IDs start with a letter or digit |
| message        | The message text. Ignore types you do not support                                                            |
| agentId        | A fixed value in your code                                                                                   |

Send the reply to the same chat with sendMessage. Its text can have up to 4,096 characters. Show a waiting message when the status is awaiting_approval.

## Register it

```js
shell.registerChannel({
  id: "telegram",
  identify: (externalId) => accounts.get(externalId),
  setup: (receive) => telegramServer.onText(receive),
  dispose: () => telegramServer.close(),
});
```

`telegramServer` is your own code. Start from [custom-channel.js](../../examples/custom-channel.js).

## Webhook details

- **Setup.** Call setWebhook with an HTTPS address and a secret_token. Telegram supports ports 443, 80, 88 and 8443.
- **Verification.** Telegram repeats your secret in the X-Telegram-Bot-Api-Secret-Token header. Compare it in constant time and refuse any other request. This proves who is calling. It is not a signature of the body.
- **Repeats.** Every update has an update_id. Remember it and ignore an update you have already handled.

## Errors

A flood control error contains retry_after, the number of seconds to wait. Treat it as PROVIDER_ERROR and wait before sending again. Treat a blocked bot or an invalid token as PROVIDER_REJECTED. The bot token is part of every request address, so never log the address.

## Test it

1. Send made-up updates through your channel with mockAI.
2. In a private test chat, check one reply, one unknown sender and one repeated update.
3. Send a request with a wrong secret. It may not reach the agent.

## Limitations

A reply that is still being prepared is lost if the process stops. In a group, every member can read the reply. Which group messages a bot receives depends on its privacy settings.
