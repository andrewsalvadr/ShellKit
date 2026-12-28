# Add one feature without changing core

1. **Pick one outcome.** Copy [welcome](../../examples/custom-module.js) to a new host. Give it a unique ID and version. Put business settings in configSchema. Register it with registerModule.
2. **Define one tool.** Write a closed input schema, output schema, descriptive name, exact permission and accurate sideEffect. Implement the handler with fixture data. Use registerTool for an independent operation or the module's tools array for portable behavior.
3. **Test directly.** Call executeTool with a verified principal. Remove the grant and expect denial. Add an unexpected input key and expect INVALID_INPUT. A handler should see neither request.
4. **Connect the data.** Declare requires, add a capability to [the matrix](../module-matrix.md) and implement the service. Follow the [company API walkthrough](../integration-guides/custom-rest-api.md). Keep credentials out of module settings.
5. **Add the profile.** Register mockAI and a profile with instructions and aiProvider. Put the tool ID into allowedTools and its required grants plus tools.execute into permissions. Authorize the caller separately. Rehearse a malicious proposal.
6. **Add references.** Register knowledgeSearch and a service implementing search. Grant only the selected collection on the profile and user. Try [the two-agent host](../../examples/multiple-agents.js) with internal text.
7. **Add a channel.** Start with consoleChannel. Implement setup(receive), identify and dispose using the [channel example](../channels.md). Verify unknown senders fail before model access.
8. **Add an interval.** Copy the schedules entry from reporting. Choose a service principal, interval and one awaited tool call. Run two ticks against a blocked handler with manualClock.
9. **Protect data.** Enforce resource ownership, strip internal fields, require review for effects, and check that unauthorized users cannot inspect history. Compare mock receipts with real actions in staging.
10. **Move the feature.** Try a second host with a different provider. Call connections() to see what depends on it, then disable it and verify unrelated tools. Run npm run verify and update documentation for each dependency.
