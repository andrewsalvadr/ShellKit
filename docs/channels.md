# Communication channels

The application chooses the agent and maps verified external IDs to trusted principals. A channel translates messages and replies. Its identify callback can return a principal or a promise resolving to one. Return undefined for an unknown identity. Shutdown waits for pending lookups and refuses new turns once stopping begins. Business decisions belong to tools.

For an interactive terminal, add this before start in [multiple-agents.js](../examples/multiple-agents.js) after defining the principal. Keep the host running until the terminal closes.

```js
import { consoleChannel } from "@shellkit/examples";
shell.registerChannel(consoleChannel("customer", principal));
```

## Custom channel pattern

Run `node examples/custom-channel.js` for a [complete offline version](../examples/custom-channel.js). It checks a signature, answers two known senders in separate threads and refuses a stranger.

The following fragment is conceptual. transport verifies inbound requests, owns the reply destination and unsubscribes on shutdown. Never accept externalId from unverified JSON.

```js
let unsubscribe;
shell.registerChannel({
  id: "inbox",
  identify: (externalId) => accounts.get(externalId),
  setup(receive) {
    unsubscribe = transport.onVerifiedMessage(async (message) => {
      const reply = await receive({
        agentId: "customer",
        externalId: message.verifiedSender,
        conversationId: message.threadKey,
        message: message.text,
      });
      await transport.reply(message, reply);
    });
  },
  dispose: () => unsubscribe?.(),
});
```

Each registered channel has its own conversation namespace. Use a server-owned thread mapping, authenticated sender and stable account namespace. Map different users to distinct principals even if they share a chat room. See [thread isolation](agents.md). Display pending approval separately from successful text. Handle rejected promises with generic messages. Restrict outbound notifications to approved destinations through a messaging service.

## Website chat and Next.js

A browser should send message text to your authenticated server. In a Next.js Node route, verify the session, look up the authorized principal, derive the agent and conversation ID, and call invokeAgent on an application-scoped runtime. Alternatively forward the request to the [REST API](api-reference.md) with a short-lived server-issued per-user credential. Keep the ShellKit bearer token out of browser bundles and public environment variables. A shared service token collapses user identity unless a trusted gateway implements the mapping. Serverless instances can lose in-memory state. Use one long-running host for this release.

See the conceptual [Telegram](integration-guides/telegram.md), [Slack](integration-guides/slack.md) and [WhatsApp](integration-guides/whatsapp.md) channels.
