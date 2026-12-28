# Slack channel

**Design only.** Create a test workspace app. Keep SLACK_SIGNING_SECRET and SLACK_BOT_TOKEN server-side. Request only the event subscriptions and read scopes needed for your chosen conversations. Verify the [chat.postMessage requirements](https://docs.slack.dev/reference/methods/chat.postMessage/) including chat:write and channel membership.

Follow [Slack request verification](https://docs.slack.dev/authentication/verifying-requests-from-slack/) on the original body with timestamp freshness and signature validation. Handle verified setup challenges separately. Deduplicate events, ignore the app's own messages and acknowledge promptly. Bind workspace, channel and sender to a verified principal. Map channel and thread to an internal conversation ID. Route to an allowlisted agent.

Implement `shell.registerChannel(slack)` following [the channel contract](../channels.md). Setup hands normalized text and verified identity to receive. Post the normalized reply to the authorized thread. Restrict proactive messages through a reviewed tool. Never expose internal results in a shared channel.

Test fake envelopes with mockAI and mockMessaging. In a development workspace check a real mention, a bad signature, a replay and a denied workspace. Handle rate limits and revoked installations without leaking tokens. Reliable delayed replies require durable job handling beyond this release.
