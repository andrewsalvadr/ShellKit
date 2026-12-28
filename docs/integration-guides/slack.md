# Slack

**Status: documentation only.** Read the [shared rules](README.md) first.

| Question           | Answer                                                                     |
| ------------------ | -------------------------------------------------------------------------- |
| What does it do?   | Delivers workplace messages and accepts replies from an app                |
| Where does it fit? | Between a Slack conversation and one agent                                 |
| Extension type     | A channel. Use a messaging.send adapter for messages that nobody asked for |
| You need           | A Slack app installed in a test workspace                                  |
| Scopes             | app_mentions:read to receive mentions and chat:write to reply              |
| Environment        | SLACK_SIGNING_SECRET and SLACK_BOT_TOKEN                                   |

Add other scopes only for the message events you subscribe to.

## Map the message

| ShellKit field | Take it from                                   |
| -------------- | ---------------------------------------------- |
| externalId     | The verified workspace ID and user ID together |
| conversationId | The channel and the thread, joined into one ID |
| message        | The text, without the mention of your app      |
| agentId        | A fixed value in your code                     |

The reply contains `text`, or `status: "awaiting_approval"`. Post it to the same thread with [chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage/). Slack recommends at most 4,000 characters per message.

## Register it

```js
shell.registerChannel({
  id: "slack",
  identify: (externalId) => accounts.get(externalId),
  setup: (receive) => slackServer.onMention(receive),
  dispose: () => slackServer.close(),
});
```

`slackServer` is your own code. Start from [custom-channel.js](../../examples/custom-channel.js).

## Webhook details

- **Setup.** Slack first sends a [url_verification](https://docs.slack.dev/reference/events/url_verification/) request. Answer with the challenge value it contains.
- **Signature.** Follow [request verification](https://docs.slack.dev/authentication/verifying-requests-from-slack/). It uses the X-Slack-Signature and X-Slack-Request-Timestamp headers and the raw body. Refuse a timestamp more than five minutes old.
- **Speed.** The [Events API](https://docs.slack.dev/apis/events-api/) expects a 2xx within three seconds and repeats a failed delivery three times. An agent is often slower, so answer first and post the reply afterwards.
- **Repeats and loops.** Remember each event ID, and ignore messages written by your own app.

## Errors

Treat a rate limit as PROVIDER_ERROR and wait for the time Slack asks for. Treat a revoked token or a missing scope as PROVIDER_REJECTED. Log the code on your server and show the user a short general message.

## Test it

1. Send made-up events through your channel with mockAI.
2. In the test workspace, mention the app from a known and an unknown user.
3. Send a wrong signature and an old timestamp. Neither may reach the agent.

## Limitations

A reply that is still being prepared is lost if the process stops. Everyone in a Slack channel can read the reply, so do not give that agent private data.
