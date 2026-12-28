// Translate framework failures to HTTP. Unknown errors never expose their message.
import { ShellKitError } from "@shellkit/core";

/** @type {Record<string,number>} */
const frameworkCodes = {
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
  STORAGE_ERROR: 503,
};

// Failures raised by Fastify itself, before a request reaches the runtime.
/** @type {Record<number,string>} */
const transportCodes = {
  400: "INVALID_INPUT",
  404: "NOT_FOUND",
  413: "TOO_LARGE",
  415: "UNSUPPORTED_MEDIA",
  429: "RATE_LIMIT",
};

/** Every code a client can receive, listed in the OpenAPI document. */
export const errorCodes = [
  ...new Set([
    ...Object.keys(frameworkCodes),
    ...Object.values(transportCodes),
    "INTERNAL_ERROR",
  ]),
];

/**
 * Send the same envelope for every failure, including URLs rejected by the router.
 * @param {import('fastify').FastifyRequest} request - Supplies the correlation ID.
 * @param {import('fastify').FastifyReply} reply - Open response.
 * @param {number} status - HTTP status.
 * @param {string} code - Public category.
 */
export function fail(request, reply, status, code) {
  reply.code(status).send({ correlationId: request.id, error: { code } });
}

/**
 * Choose a safe status and code for an error caught by Fastify.
 * @param {any} error - Runtime, validation or unexpected failure.
 * @returns {{status:number,code:string}} Public description.
 */
export function describeError(error) {
  if (
    error instanceof ShellKitError &&
    Object.hasOwn(frameworkCodes, error.code)
  )
    return { status: frameworkCodes[error.code], code: error.code };
  const status = Number(error?.statusCode);
  if (Object.hasOwn(transportCodes, status))
    return { status, code: transportCodes[status] };
  return { status: 500, code: "INTERNAL_ERROR" };
}
