// Response shapes shared by JSON serialization and the OpenAPI document.
// Serialization drops any field missing here, so update these with the contract types.
import { fields, identifier } from "@shellkit/contracts";
import { errorCodes } from "./errors.js";

const text = { type: "string" };
const number = { type: "number" };
const count = { type: "integer", minimum: 0 };
const timestamp = { type: "string", format: "date-time" };
// Tool output and approval summaries are defined by each registered tool or host.
const anyValue = {};
const outcome = {
  executionId: identifier,
  correlationId: identifier,
  status: {
    type: "string",
    enum: [
      "succeeded",
      "failed",
      "denied",
      "timed_out",
      "cancelled",
      "duplicate",
      "awaiting_approval",
    ],
  },
};
const outcomeKeys = Object.keys(outcome);

export const identifiers = { type: "array", items: identifier };

export const health = fields({
  state: {
    type: "string",
    enum: [
      "created",
      "initializing",
      "initialized",
      "starting",
      "running",
      "stopping",
      "stopped",
    ],
  },
});

export const toolResult = fields(
  { ...outcome, output: anyValue, approvalId: identifier },
  outcomeKeys,
);

export const agentReply = fields(
  { ...outcome, text, approvalId: identifier, toolCalls: count },
  outcomeKeys,
);

export const dispatchResult = fields(
  {
    ...outcome,
    eventId: identifier,
    outcomes: {
      type: "array",
      items: fields(
        { ...outcome, id: identifier, approvalId: identifier, error: text },
        [...outcomeKeys, "id"],
      ),
    },
  },
  [...outcomeKeys, "eventId"],
);

export const execution = fields(
  {
    ...outcome,
    id: identifier,
    kind: {
      type: "string",
      enum: ["tool", "agent", "event", "handler", "schedule"],
    },
    principalId: identifier,
    source: identifier,
    startedAt: timestamp,
    endedAt: timestamp,
    durationMs: number,
    parentExecutionId: identifier,
    eventId: identifier,
    causationId: identifier,
    approvalId: identifier,
    agentId: identifier,
    moduleId: identifier,
    attempts: count,
    error: text,
  },
  [
    ...outcomeKeys,
    "id",
    "kind",
    "principalId",
    "source",
    "startedAt",
    "endedAt",
    "durationMs",
  ],
);
export const executions = { type: "array", items: execution };

export const approval = fields(
  {
    id: identifier,
    executionId: identifier,
    principalId: identifier,
    tool: identifier,
    status: {
      type: "string",
      enum: ["pending", "approved", "rejected", "expired", "consumed"],
    },
    createdAt: number,
    expiresAt: number,
    agentId: identifier,
    arguments: anyValue,
    reviewerId: identifier,
  },
  [
    "id",
    "executionId",
    "principalId",
    "tool",
    "status",
    "createdAt",
    "expiresAt",
  ],
);
export const approvals = { type: "array", items: approval };

/**
 * Wrap one route's data in the shared success and failure envelopes.
 * @param {object} data - Schema of the data field.
 * @returns {object} Fastify response schemas by status.
 */
export function responses(data) {
  return {
    200: {
      description: "Accepted. Check data.status where present.",
      ...fields({ correlationId: identifier, data }),
    },
    default: {
      description: "Failure with a public error code.",
      ...fields({
        correlationId: identifier,
        error: fields({ code: { type: "string", enum: errorCodes } }),
      }),
    },
  };
}
