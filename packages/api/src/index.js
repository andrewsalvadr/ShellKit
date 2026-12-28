// Optional HTTP boundary. Only the authenticator can assign a principal.
import Fastify from "fastify";
import swagger from "@fastify/swagger";
import rateLimit from "@fastify/rate-limit";
import cors from "@fastify/cors";
import { randomUUID } from "node:crypto";
import { authorize, ShellKitError } from "@shellkit/core";
import { fields, identifier, label, ensure } from "@shellkit/contracts";
/** @typedef {import('@shellkit/contracts').Principal} Principal */

const codes = {
  UNAUTHENTICATED: 401,
  PERMISSION_DENIED: 403,
  INVALID_INPUT: 400,
  INVALID_OUTPUT: 502,
  TOOL_NOT_FOUND: 404,
  AGENT_NOT_FOUND: 404,
  EVENT_NOT_FOUND: 404,
  EXECUTION_NOT_FOUND: 404,
  APPROVAL_NOT_FOUND: 404,
  APPROVAL_MISMATCH: 409,
  APPROVAL_INVALID: 409,
  APPROVAL_REQUIRED: 409,
  APPROVAL_EXPIRED: 410,
  DUPLICATE_ACTION: 409,
  CONVERSATION_BUSY: 409,
  TOOL_LIMIT: 422,
  ITERATION_LIMIT: 422,
  PROVIDER_ERROR: 502,
  PROVIDER_REJECTED: 502,
  DESTINATION_DENIED: 502,
  EXECUTION_TIMEOUT: 504,
  EXECUTION_CANCELLED: 408,
  NOT_RUNNING: 503,
};
/**
 * Local bearer lookup.
 * @param {Map<string,Principal>} identities - Server-held opaque token map.
 * @returns {(header?:string)=>Principal|undefined}
 */
export function bearer(identities) {
  return (header) =>
    header?.startsWith("Bearer ") && header.length > 7
      ? identities.get(header.slice(7))
      : undefined;
}

/**
 * Send the same envelope for every failure, including URLs rejected by the router.
 * @param {import('fastify').FastifyRequest} request - Supplies the correlation ID.
 * @param {import('fastify').FastifyReply} reply - Open response.
 * @param {number} status - HTTP status.
 * @param {string} code - Public category.
 */
function fail(request, reply, status, code) {
  reply.code(status).send({ correlationId: request.id, error: { code } });
}

/**
 * Build an authenticated API around a started runtime. Closing the server stops the runtime.
 * @param {ReturnType<import('@shellkit/core').createShellKit>} shell - Public facade.
 * @param {{authenticate:(header?:string)=>Principal|undefined|Promise<Principal|undefined>,origins?:string[],requestsPerMinute?:number}} settings - Explicit authentication and limits.
 */
export async function createApi(
  shell,
  { authenticate, origins = [], requestsPerMinute = 60 },
) {
  ensure(typeof authenticate === "function" && !origins.includes("*"));
  // The plugin silently replaces an invalid limit with its own default of 1000.
  ensure(
    Number.isInteger(requestsPerMinute) && requestsPerMinute > 0,
    "INVALID_CONFIGURATION",
    "requestsPerMinute must be a positive integer",
  );
  const app = Fastify({
    bodyLimit: 65536,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    // Match the longest valid identifier. The router default is 100.
    routerOptions: { maxParamLength: 128 },
    // A malformed URL matches no route, so it never reaches setErrorHandler.
    frameworkErrors: (_error, request, reply) =>
      fail(request, reply, 400, "INVALID_INPUT"),
    ajv: {
      customOptions: {
        removeAdditional: false,
        coerceTypes: false,
        useDefaults: false,
      },
    },
  });
  const users = new WeakMap();
  await app.register(swagger, {
    openapi: {
      info: { title: "ShellKit", version: "0.1.0" },
      components: {
        securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } },
      },
      security: [{ bearerAuth: [] }],
    },
  });
  await app.register(cors, { origin: origins.length ? origins : false });
  await app.register(rateLimit, {
    global: false,
    max: requestsPerMinute,
    timeWindow: 60000,
  });
  // Count every request before authentication. Otherwise failed logins and
  // unknown routes would never use up the limit.
  app.addHook("onRequest", app.rateLimit());
  app.addHook("onClose", async () => shell.stop());
  app.addHook("onRequest", async (request) => {
    const principal = await authenticate(request.headers.authorization);
    ensure(principal, "UNAUTHENTICATED");
    authorize(principal, []);
    // Body parsing can yield while the host refreshes its account cache.
    users.set(request, structuredClone(principal));
  });
  app.setErrorHandler((error, request, reply) => {
    const known =
      error instanceof ShellKitError && Object.hasOwn(codes, error.code);
    const httpStatus = Number(/** @type {any} */ (error)?.statusCode);
    const status = known
      ? codes[error.code]
      : [400, 404, 413, 415, 429].includes(httpStatus)
        ? httpStatus
        : 500;
    const code = known
      ? error.code
      : ({
          400: "INVALID_INPUT",
          404: "NOT_FOUND",
          413: "TOO_LARGE",
          415: "UNSUPPORTED_MEDIA",
          429: "RATE_LIMIT",
        }[status] ?? "INTERNAL_ERROR");
    fail(request, reply, status, code);
  });
  app.setNotFoundHandler((request, reply) =>
    fail(request, reply, 404, "NOT_FOUND"),
  );
  /**
   * Share route schemas with OpenAPI and wrap results.
   * @param {'GET'|'POST'} method - Verb.
   * @param {string} path - Relative path.
   * @param {object} schema - Request shape.
   * @param {Function} handle - Authorized operation.
   */
  function route(method, path, schema, handle) {
    app.route({
      method,
      url: "/api/v1/" + path,
      schema: {
        ...schema,
        response: {
          200: fields({ correlationId: identifier, data: {} }),
          default: fields({
            correlationId: identifier,
            error: fields({ code: identifier }),
          }),
        },
      },
      handler: async (request) => {
        const principal = users.get(request);
        const data = await handle(request, {
          principal,
          correlationId: request.id,
        });
        return { correlationId: request.id, data };
      },
    });
  }
  route("GET", "health", {}, () => shell.health());
  for (const key of ["modules", "agents", "tools"])
    route("GET", key, {}, (_request, { principal }) => {
      authorize(principal, ["registry.read"]);
      return shell.inspect()[key];
    });
  const keys = { approvalId: identifier, idempotencyKey: identifier };
  route(
    "POST",
    "tools/:toolId/execute",
    {
      params: fields({ toolId: identifier }),
      body: fields({ input: {}, ...keys }, ["input"]),
    },
    ({ params, body }, { principal, correlationId }) =>
      shell.executeTool(params.toolId, body.input, {
        principal,
        correlationId,
        approvalId: body.approvalId,
        idempotencyKey: body.idempotencyKey,
      }),
  );
  route(
    "POST",
    "agents/:agentId/chat",
    {
      params: fields({ agentId: identifier }),
      body: fields({ message: label, conversationId: identifier, ...keys }, [
        "message",
      ]),
    },
    ({ params, body }, options) =>
      shell.invokeAgent(params.agentId, body.message, {
        ...options,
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
      body: fields(
        {
          id: identifier,
          type: identifier,
          version: { type: "integer", minimum: 1 },
          data: {},
        },
        ["id", "type", "data"],
      ),
    },
    ({ body }, options) => shell.dispatch({ ...body, source: "api" }, options),
  );
  const page = { type: "string", pattern: "^[0-9]{1,8}$" };
  route(
    "GET",
    "executions",
    { querystring: fields({ offset: page, limit: page }, []) },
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
    { params: fields({ executionId: identifier }) },
    ({ params }, { principal }) => {
      const entry = shell
        .history(principal)
        .find((item) => item.executionId === params.executionId);
      ensure(entry, "EXECUTION_NOT_FOUND");
      return entry;
    },
  );
  route("GET", "approvals", {}, (_request, { principal }) =>
    shell.listApprovals(principal),
  );
  route(
    "POST",
    "approvals/:approvalId/resolve",
    {
      params: fields({ approvalId: identifier }),
      body: fields({
        decision: { type: "string", enum: ["approve", "reject"] },
      }),
    },
    ({ params, body }, { principal }) =>
      shell.resolveApproval(params.approvalId, body.decision, principal),
  );
  await app.ready();
  return app;
}
