# Connect an outside service

These guides explain how a service would connect to ShellKit. Check the status first.

| Service                                | Extension type                       | Status                               |
| -------------------------------------- | ------------------------------------ | ------------------------------------ |
| [Company REST API](custom-rest-api.md) | Adapter and module                   | Runnable example with a local server |
| [OpenAI](openai.md)                    | AI provider                          | Documentation only                   |
| [n8n](n8n.md)                          | Adapter, or a client of the REST API | Documentation only                   |
| [Supabase](supabase.md)                | Data adapter or knowledge provider   | Documentation only                   |
| [Stripe](stripe.md)                    | Module that declares payment events  | Documentation only                   |
| [Slack](slack.md)                      | Channel                              | Documentation only                   |
| [Telegram](telegram.md)                | Channel                              | Documentation only                   |
| [WhatsApp](whatsapp.md)                | Channel                              | Documentation only                   |

"Documentation only" means that no code for the service ships with ShellKit and nobody has tested it against a real account. The provider facts were checked against official documentation on 28 December 2026. Providers change, so follow the linked pages before you build. Code fragments in these guides are conceptual. Names such as `verifySlackRequest` are functions that you write.

## Rules that apply to every service

### Secrets

- Read credentials from environment variables in your server process. Core never reads them. [.env.example](../../.env.example) lists the names used in these guides.
- Pass a credential only to the adapter that needs it. Never place it in module config, prompts, tool results, IDs or error messages.
- Create the key with the smallest set of permissions, in a test account first.

### Incoming webhooks

ShellKit has no webhook route of its own. Your server receives the request and follows these steps.

1. Keep the raw body. Signatures are calculated over the exact bytes, so parsing first breaks them.
2. Check the signature and the timestamp. Stop here if either is wrong.
3. Find the sender in your own account table. Never take an identity or permission from the message.
4. Pass the message to a channel, or a business event to `shell.dispatch`. Use the provider's event ID as the event `id` so a repeated delivery is recognized.
5. Answer quickly. Most providers send the event again after a slow or failed response.

Step 4 has a limit. ShellKit claims an event ID before its handlers run. If a handler fails, a repeated delivery returns `duplicate` and does not run it again. With the default storage, the claims disappear on restart. Save important events in your own database before you acknowledge them.

[custom-channel.js](../../examples/custom-channel.js) runs steps 1 to 4 offline.

### Errors

| The provider says                                 | Throw this ShellKitError code | Effect                                              |
| ------------------------------------------------- | ----------------------------- | --------------------------------------------------- |
| Too busy, rate limited or a 5xx                   | PROVIDER_ERROR                | A tool with retries may try again                   |
| Wrong credential, no access or a rejected request | PROVIDER_REJECTED             | Never retried                                       |
| Success with an unusable body                     | INVALID_OUTPUT                | Never retried, because the action may have happened |

ShellKit retries immediately and does not wait. If a provider tells you how long to wait, respect that inside your adapter. [httpService](custom-rest-api.md) already applies this table.

### Testing

Start with a local stand-in and mockAI. Test a correct call, a denied caller, a wrong signature and a repeated delivery. Then repeat the same four cases in the provider's test environment, with a test account and nobody else's data.
