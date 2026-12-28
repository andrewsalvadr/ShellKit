// All REST routes. Each one calls a public ShellKit function and contains no business rules.
import { authorize } from "@shellkit/core";
import { ensure, fields, identifier, label } from "@shellkit/contracts";
import * as schemas from "./schemas.js";

/**
 * Work done by one route. It receives the checked request, the logged-in caller
 * and the open reply.
 * @typedef {(request:any,caller:{principal:import('@shellkit/contracts').Principal,correlationId:string},reply:import('fastify').FastifyReply)=>unknown} Handle
 */

/**
 * Cancel a chat turn when the client disconnects, so no more model calls are
 * paid for.
 * @param {import('fastify').FastifyReply} reply - Reply to the client.
 * @returns {AbortSignal} Signal that is triggered by an early disconnect.
 */
function disconnectSignal(reply) {
  const controller = new AbortController();
  reply.raw.once("close", () => {
    if (!reply.raw.writableFinished) controller.abort();
  });

  return controller.signal;
}

/**
 * Add all REST routes to the server. The caller always comes from the login,
 * never from the request body.
 * @param {import('fastify').FastifyInstance} app - Web server with the login check.
 * @param {ReturnType<import('@shellkit/core').createShellKit>} shell - ShellKit runtime.
 * @param {(request:object)=>import('@shellkit/contracts').Principal} identify - Returns the caller of a request.
 */
export function registerRoutes(app, shell, identify) {
  /**
   * Add one route with its input checks, documentation and standard reply
   * shape.
   * @param {'GET'|'POST'} method - HTTP method.
   * @param {string} path - Path after /api/v1/.
   * @param {{summary:string,data:object,params?:object,body?:object,querystring?:object}} schema - Shape of the request and of the reply data.
   * @param {Handle} handle - Does the work for this route.
   */
  function route(method, path, { data, ...schema }, handle) {
    app.route({
      method,
      url: "/api/v1/" + path,
      schema: { ...schema, response: schemas.responses(data) },
      /** Do the work and wrap the result in the standard reply. */
      handler: async (request, reply) => {
        const caller = {
          principal: identify(request),
          correlationId: request.id,
        };

        return {
          correlationId: request.id,
          data: await handle(request, caller, reply),
        };
      },
    });
  }

  route(
    "GET",
    "health",
    { summary: "Read the runtime state", data: schemas.health },
    () => shell.health(),
  );

  for (const key of ["modules", "agents", "tools"])
    route(
      "GET",
      key,
      { summary: "List registered " + key, data: schemas.identifiers },
      (_request, { principal }) => {
        authorize(principal, ["registry.read"]);
        return shell.inspect()[key];
      },
    );

  const keys = { approvalId: identifier, idempotencyKey: identifier };
  // A dropped connection does not cancel direct tools or events. Interrupting a
  // write leaves its outcome unknown, and a claimed event cannot be redelivered.
  route(
    "POST",
    "tools/:toolId/execute",
    {
      summary: "Execute one registered tool",
      params: fields({ toolId: identifier }),
      body: fields({ input: {}, ...keys }, ["input"]),
      data: schemas.toolResult,
    },
    ({ params, body }, caller) =>
      shell.executeTool(params.toolId, body.input, {
        ...caller,
        approvalId: body.approvalId,
        idempotencyKey: body.idempotencyKey,
      }),
  );

  route(
    "POST",
    "agents/:agentId/chat",
    {
      summary: "Send one message to an agent",
      params: fields({ agentId: identifier }),
      body: fields({ message: label, conversationId: identifier, ...keys }, [
        "message",
      ]),
      data: schemas.agentReply,
    },
    ({ params, body }, caller, reply) =>
      shell.invokeAgent(params.agentId, body.message, {
        ...caller,
        signal: disconnectSignal(reply),
        conversationId: body.conversationId,
        conversationScope: "rest",
        approvalId: body.approvalId,
        idempotencyKey: body.idempotencyKey,
      }),
  );

  route(
    "POST",
    "events",
    {
      summary: "Publish an event and wait for its handlers",
      body: fields(
        {
          id: identifier,
          type: identifier,
          version: { type: "integer", minimum: 1 },
          data: {},
        },
        ["id", "type", "data"],
      ),
      data: schemas.dispatchResult,
    },
    ({ body }, caller) => shell.dispatch({ ...body, source: "api" }, caller),
  );

  const page = { type: "string", pattern: "^[0-9]{1,8}$" };
  route(
    "GET",
    "executions",
    {
      summary: "List completed executions, newest first",
      querystring: fields({ offset: page, limit: page }, []),
      data: schemas.executions,
    },
    ({ query }, { principal }) => {
      const offset = Number(query.offset ?? 0),
        limit = Number(query.limit ?? 25);
      ensure(limit >= 1 && limit <= 100, "INVALID_INPUT");
      return shell.history(principal).slice(offset, offset + limit);
    },
  );

  route(
    "GET",
    "executions/:executionId",
    {
      summary: "Read one retained execution",
      params: fields({ executionId: identifier }),
      data: schemas.execution,
    },
    ({ params }, { principal }) => {
      const entry = shell
        .history(principal)
        .find((item) => item.executionId === params.executionId);

      ensure(entry, "EXECUTION_NOT_FOUND");
      return entry;
    },
  );

  route(
    "GET",
    "approvals",
    { summary: "List sanitized review requests", data: schemas.approvals },
    (_request, { principal }) => shell.listApprovals(principal),
  );

  route(
    "POST",
    "approvals/:approvalId/resolve",
    {
      summary: "Approve or reject one pending request",
      params: fields({ approvalId: identifier }),
      body: fields({
        decision: { type: "string", enum: ["approve", "reject"] },
      }),
      data: schemas.approval,
    },
    ({ params, body }, { principal }) =>
      shell.resolveApproval(params.approvalId, body.decision, principal),
  );
}
