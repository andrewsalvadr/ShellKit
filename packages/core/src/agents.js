// A model proposes one action per iteration. Only the executor can authorize it.
import { checks, ensure, explain, ShellKitError } from "@shellkit/contracts";
import { conversations } from "./conversations.js";
import { authorize, bounded, checkSignal } from "./execution.js";

/**
 * Limit the model's view to definitions granted to both the caller and profile.
 * @param {Map} tools - Registered operations.
 * @param {string[]} allowed - Agent allowlist.
 * @param {string[]} permissions - Effective grants for this turn.
 * @returns {import('@shellkit/contracts').Prompt["tools"]} Safe definitions.
 */
function availableTools(tools, allowed, permissions) {
  return allowed
    .map((name) => tools.get(name))
    .filter((tool) =>
      ["tools.execute", ...tool.requiredPermissions].every((grant) =>
        permissions.includes(grant),
      ),
    )
    .map(({ id, description, inputSchema }) => ({
      id,
      description,
      inputSchema,
    }));
}

/**
 * Copy both sides of the provider call so it cannot mutate the conversation
 * or earlier tool results. Only the cancellation signal is shared.
 * @param {import('@shellkit/contracts').Adapter} adapter - Selected AI provider.
 * @param {import('@shellkit/contracts').Prompt} prompt - Turn and prior results.
 * @returns {Promise<import('@shellkit/contracts').Proposal>} Validated decision.
 */
async function propose({ id, service }, { signal, ...data }) {
  checkSignal(signal);
  const provider = /** @type {import('@shellkit/contracts').AI} */ (service);
  let proposal;
  try {
    proposal = structuredClone(
      await provider.generate({ ...structuredClone(data), signal }),
    );
  } catch (cause) {
    checkSignal(signal);
    throw new ShellKitError(
      "PROVIDER_ERROR",
      "AI provider " + id + " failed. See cause",
      { cause },
    );
  }
  checkSignal(signal);
  explain("AI provider " + id + " reply", () =>
    checks.proposal(proposal, "PROVIDER_ERROR"),
  );
  return proposal;
}

/**
 * Run a bounded conversation with one provider.
 * @param {any} env - Runtime services.
 * @param {Function} execute - Tool gateway.
 * @returns Agent entry point.
 */
export function orchestration(env, execute) {
  const turn = conversations(env.storage);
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
      authorize(scope.principal, ["agents.invoke", "agents." + id]);
      ensure(
        agent,
        "AGENT_NOT_FOUND",
        "agent " + id + " is not registered or is switched off",
      );
      checks.message(message, "INVALID_INPUT");
      const principal = {
        id: scope.principal.id,
        permissions: scope.principal.permissions.filter((p) =>
          agent.permissions.includes(p),
        ),
      };
      const {
        timeoutMs = 30000,
        maxIterations = 8,
        maxToolCalls = 5,
      } = agent.limits ?? {};
      return turn(agent, scope, principal.permissions, message, (messages) =>
        bounded(scope.signal, timeoutMs, async (signal) => {
          const tools = availableTools(
            env.plan.tools,
            agent.allowedTools,
            principal.permissions,
          );
          const provider = env.plan.adapters.get(agent.aiProvider);
          const results = [];
          for (let iteration = 0; iteration < maxIterations; iteration++) {
            const hasToolBudget = results.length < maxToolCalls;
            const canReturnResult = iteration + 1 < maxIterations;
            const proposal = await propose(provider, {
              signal,
              instructions: agent.instructions,
              messages,
              tools: hasToolBudget && canReturnResult ? tools : [],
              results,
              model: agent.model,
            });
            checkSignal(signal);
            if (proposal.type === "final") {
              ensure(!scope.approvalId || results.length, "APPROVAL_MISMATCH");
              return { text: proposal.text, toolCalls: results.length };
            }
            ensure(hasToolBudget, "TOOL_LIMIT");
            // Avoid executing an action we already know cannot receive a follow-up turn.
            ensure(canReturnResult, "ITERATION_LIMIT");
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
        }),
      );
    });
  }
  return invoke;
}
