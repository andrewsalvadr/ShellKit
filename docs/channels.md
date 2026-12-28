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

The browser sends text to your own server. Your server knows who is logged in and calls ShellKit. This conceptual Next.js route shows the idea. `getShell` returns one started runtime, and `getUser` checks your session.

```js
// app/api/chat/route.js
export const runtime = "nodejs";

export async function POST(request) {
  const user = await getUser(request);
  if (!user) return Response.json({ error: "Sign in first" }, { status: 401 });
  const { message } = await request.json();
  const shell = await getShell();
  try {
    const { status, text } = await shell.invokeAgent("customer", message, {
      principal: { id: user.id, permissions: user.permissions },
      conversationScope: "website",
      conversationId: user.threadId,
      signal: request.signal,
    });
    return Response.json({ status, text });
  } catch (error) {
    return Response.json({ error: publicErrorCode(error) }, { status: 400 });
  }
}
```

- The agent, user and thread come from the server. The browser sends only the message.
- Import publicErrorCode from @shellkit/contracts, so private details stay on the server.
- Keep one runtime for the whole process. Development servers reload files, so store the started runtime on `globalThis`.
- Use one long-running Node server for this release. Serverless instances can lose the in-memory state between requests.

You can also run ShellKit as a separate service and call its [REST API](api-reference.md) from your server. Never put its token in browser code. If all users share one token, ShellKit sees them as one person.

See the conceptual [Telegram](integration-guides/telegram.md), [Slack](integration-guides/slack.md) and [WhatsApp](integration-guides/whatsapp.md) channels.
