// A model proposes one action per iteration. Only the executor can authorize it.
import { checks, ensure, ShellKitError } from "@shellkit/contracts";
import { authorize, bounded, checkSignal } from "./execution.js";

/**
 * Run a bounded conversation with one provider.
 * @param {any} env - Runtime services.
 * @param {Function} execute - Tool gateway.
 * @returns Agent entry point.
 */
export function orchestration(env, execute) {
  const busy = new Set();
  /**
   * Isolate conversations by agent, identity and current grants.
   * @param {string} id - Profile.
   * @param {string} message - Untrusted text.
   * @param {any} options - Caller scope.
   * @returns {Promise<any>}
   */
  async function invoke(id, message, options) {
    const agent = env.plan.agents.get(id);
    return env.record("agent", id, { ...options, agent }, async (scope) => {
      ensure(agent, "AGENT_NOT_FOUND");
      authorize(scope.principal, ["agents.invoke", "agents." + id]);
      checks.message(message, "INVALID_INPUT");
      const { conversationId } = scope;
      if (conversationId !== undefined)
        checks.id(conversationId, "INVALID_INPUT");
      const principal = {
        id: scope.principal.id,
        permissions: scope.principal.permissions.filter((p) =>
          agent.permissions.includes(p),
        ),
      };
      const key =
        conversationId &&
        JSON.stringify([
          "chat",
          id,
          principal.id,
          principal.permissions.slice().sort(),
          conversationId,
        ]);
      if (key) {
        ensure(!busy.has(key), "CONVERSATION_BUSY");
        busy.add(key);
      }
      const {
        timeoutMs = 30000,
        maxIterations = 8,
        maxToolCalls = 5,
      } = agent.limits ?? {};
      try {
        return await bounded(scope.signal, timeoutMs, async (signal) => {
          const messages = [
            ...((key && env.storage.get(key)) || []),
            { role: "user", text: message },
          ];
          const tools = agent.allowedTools
            .map((name) => env.plan.tools.get(name))
            .filter((tool) =>
              ["tools.execute", ...tool.requiredPermissions].every((p) =>
                principal.permissions.includes(p),
              ),
            )
            .map(({ id, description, inputSchema }) => ({
              id,
              description,
              inputSchema,
            }));
          const provider = env.plan.adapters.get(agent.aiProvider).service;
          const results = [];
          for (let iteration = 0; iteration < maxIterations; iteration++) {
            checkSignal(signal);
            let proposal;
            try {
              const prompt = structuredClone({
                instructions: agent.instructions,
                messages,
                tools,
                results,
                model: agent.model,
              });
              proposal = structuredClone(
                await provider.generate({ ...prompt, signal }),
              );
            } catch {
              checkSignal(signal);
              throw new ShellKitError("PROVIDER_ERROR");
            }
            checkSignal(signal);
            checks.proposal(proposal, "PROVIDER_ERROR");
            if (proposal.type === "final") {
              ensure(!scope.approvalId || results.length, "APPROVAL_MISMATCH");
              if (key)
                env.storage.set(
                  key,
                  [
                    ...messages,
                    { role: "assistant", text: proposal.text },
                  ].slice(-20),
                );
              return { text: proposal.text, toolCalls: results.length };
            }
            ensure(results.length < maxToolCalls, "TOOL_LIMIT");
            const { tool, input } = proposal;
            const result = await execute(tool, input, {
              ...scope,
              principal,
              signal,
              source: id,
              approvalId: results.length ? undefined : scope.approvalId,
            });
            if (result.status === "awaiting_approval")
              return { status: result.status, approvalId: result.approvalId };
            results.push({ tool, input, output: result.output });
          }
          throw new ShellKitError("ITERATION_LIMIT");
        });
      } finally {
        if (key) busy.delete(key);
      }
    });
  }
  return invoke;
}
