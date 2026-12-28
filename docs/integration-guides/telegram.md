# Telegram channel

**Design only.** A channel translates bot updates into turns. Create a dedicated test bot and keep TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET on the server. Limit chat access and bot privileges to the needed conversations. Check the [Bot API](https://core.telegram.org/bots/api) for current webhook, privacy and delivery settings.

Configure a private HTTPS webhook with secret_token. Validate X-Telegram-Bot-Api-Secret-Token, deduplicate update identifiers and accept only supported message types from approved chats. Map bot, sender and chat IDs through a trusted account table. Never grant access from the display name. Use a stable internal thread key.

Implement the [channel pattern](../channels.md) with id telegram and register `shell.registerChannel(telegram)`. Setup passes verified externalId, conversationId, fixed agentId and message to receive. Translate final text to an outbound reply in the original chat. Show review status for pending actions. For proactive notifications use a distinct messaging.send service with approved destinations.

Replay fake updates through a test transport and mockAI. In a private test chat verify one reply, an unknown sender denial, duplicate suppression and invalid-secret rejection. Bound retries on temporary delivery errors. Redact bot URLs and avoid private data in groups. Group permissions and delivery limits require deployment-specific checks.
