# WhatsApp Business messaging

**Design only.** Use the [official WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform). Prepare an authorized business account, app, test sender and approved recipients. Store WHATSAPP_TOKEN and WHATSAPP_APP_SECRET server-side. Verify required messaging permissions, token lifecycle, callback validation, current consent rules, template approvals and conversation windows for your account before implementation.

Implement the [channel contract](../channels.md) as `shell.registerChannel(whatsapp)`. Complete callback verification and authenticate every delivery against the provider's current signature procedure. Separate inbound content from delivery status events. Deduplicate message IDs. Resolve business number and verified sender to a local principal, conversation and allowed profile. Never accept privileges from message text.

Translate receive's result into an allowed text response or approved template. Record delivery receipts independently. Keep proactive sending behind messaging.send and human review. Require opt-in and honor opt-out even if the model proposes contact.

Use a fixture transport, mockAI and mockMessaging for unverified senders, duplicates, expired consent and pending approvals. With a test number verify actual delivery and status transitions. Handle failed templates, rate limits and token expiry without blind retries. No account onboarding, template management or real delivery is included.
