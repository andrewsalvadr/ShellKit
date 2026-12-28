// Run AI agents. The model only suggests an action. ShellKit checks it and runs it.
import { checks, ensure, explain, ShellKitError } from "@shellkit/contracts";
import { conversations } from "./conversations.js";
import { authorize, bounded, checkSignal } from "./execution.js";

/**
 * Choose which tools the model may see. A tool is hidden unless the caller and
 * the agent both have its permissions.
 * @param {Map<string,any>} tools - All registered tools.
 * @param {string[]} allowed - Tool IDs on the agent's list.
 * @param {string[]} permissions - Permissions that the caller and the agent share.
 * @returns {import('@shellkit/contracts').Prompt["tools"]} Name, description and input shape of each visible tool.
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
 * Ask the AI model what to do next and check the shape of its answer. The
 * model gets copies, so it cannot change the conversation.
 * @param {import('@shellkit/contracts').Adapter} adapter - AI provider chosen by the agent.
 * @param {import('@shellkit/contracts').Prompt} prompt - Instructions, messages, tools and earlier results.
 * @returns {Promise<import('@shellkit/contracts').Proposal>} Final text, or a suggested tool call.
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
 * Create the function that runs agent conversations.
 * @param {import('./execution.js').Runtime} env - Shared parts of this runtime, such as the plan, storage and settings.
 * @param {Function} execute - Runs a tool with all checks.
 * @returns Function that handles one message.
 */
export function orchestration(env, execute) {
  const turn = conversations(env.storage);

  /**
   * Answer one message. The model may suggest tools several times. Each
   * suggestion is checked and run by ShellKit, and the result goes back to the
   * model until it gives a final answer or reaches a limit.
   * @param {string} id - Agent ID.
   * @param {string} message - Text from the user.
   * @param {any} options - Details of this call, such as the caller, agent, IDs and cancellation signal.
   * @returns {Promise<any>} Reply text, or an approval ID when a person must decide first.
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
        permissions: scope.principal.permissions.filter(
          (/** @type {string} */ permission) =>
            agent.permissions.includes(permission),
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
          /** @type {any[]} */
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
