// Shared types, data checks and errors. Every other package builds on this one.
import { Ajv } from "ajv";

export const contractVersion = "0.1.0";

/**
 * @typedef {{id:string,permissions:string[]}} Principal
 * @typedef {{principal:Principal,signal?:AbortSignal,correlationId?:string,conversationId?:string,conversationScope?:string,approvalId?:string,idempotencyKey?:string}} Options
 * @typedef {{capability:string,optional?:boolean,methods?:string[]}} Requirement
 * @typedef {{dependencies:Record<string,any>,config:Record<string,any>}} Services
 * @typedef {Services & {principal:Principal,signal:AbortSignal,agentId?:string,collections:string[],correlationId:string,idempotencyKey?:string}} Context
 * @typedef {{status:'succeeded'|'awaiting_approval',executionId:string,correlationId:string,output?:any,approvalId?:string}} Result
 * @typedef {{executionId:string,correlationId:string,principalId:string,parentExecutionId?:string,eventId?:string,causationId?:string,approvalId?:string,attempts?:number,kind:string,id:string,status:string,source:string,agentId?:string,moduleId?:string,startedAt:string,endedAt:string,durationMs:number,error?:string}} Execution
 * @typedef {{id:string,executionId:string,principalId:string,tool:string,agentId?:string,arguments:unknown,createdAt:number,expiresAt:number,status:'pending'|'approved'|'rejected'|'expired'|'consumed',reviewerId?:string}} Approval
 * @typedef {{status:string,executionId:string,correlationId:string,eventId:string,outcomes?:{id:string,executionId:string,correlationId:string,status:string,approvalId?:string,error?:string}[]}} DispatchResult
 * @typedef {{id?:string,type:string,data:unknown,source?:string,version?:number,causationId?:string}} Event
 * @typedef {Context & {executeTool:(id:string,input:unknown,options?:{idempotencyKey?:string})=>Promise<Result>,dispatch:(event:Event)=>Promise<DispatchResult>}} TaskContext
 * @typedef {{id:string,name:string,description:string,inputSchema:object,outputSchema?:object,requiredPermissions:string[],sideEffect:'read-only'|'internal-write'|'external-communication'|'financial'|'destructive',approval?:boolean,requires?:Requirement[],timeoutMs?:number,retries?:number,idempotent?:boolean,handler:(input:any,context:Context)=>any}} Tool
 * @typedef {{id:string,type:string,optional?:boolean,handler:(event:Event & {id:string,timestamp:string,correlationId:string},context:TaskContext)=>any}} Handler
 * @typedef {{id:string,intervalMs:number,principal:Principal,timeoutMs?:number,handler:(context:TaskContext)=>any}} Schedule
 * @typedef {{id:string,name:string,version:string,description?:string,requires?:Requirement[],provides?:string[],configSchema?:object,tools?:Tool[],events?:{type:string,schema:object,version?:number}[],eventHandlers?:Handler[],schedules?:Schedule[],setup?:(services:Services)=>any,dispose?:()=>any}} Module
 * @typedef {{id:string,name:string,instructions:string,aiProvider:string,allowedTools:string[],permissions:string[],knowledgeCollections?:string[],model?:object,limits?:{maxIterations?:number,maxToolCalls?:number,maxHistoryTurns?:number,timeoutMs?:number}}} Agent
 * @typedef {{instructions:string,messages:{role:string,text:string}[],tools:{id:string,description:string,inputSchema:object}[],results:{tool:string,input:unknown,output:any}[],model?:object,signal:AbortSignal}} Prompt
 * @typedef {{type:'final',text:string}|{type:'tool',tool:string,input:unknown}} Proposal
 * @typedef {{sourceId:string,title:string,collection:string,text:string,score?:number,url?:string,metadata?:object}} Source
 * @typedef {{generate:(prompt:Prompt)=>Proposal|Promise<Proposal>}} AI
 * @typedef {AI & {id:string,dispose?:()=>any}} AIProvider
 * @typedef {{collection:string,query:string,limit?:number}} KnowledgeQuery
 * @typedef {Pick<Context,"principal"|"agentId"|"collections"|"correlationId"|"signal">} KnowledgeContext
 * @typedef {{search:(input:KnowledgeQuery,context:Context)=>Source[]|Promise<Source[]>}} Knowledge
 * @typedef {{id:string,search:(input:KnowledgeQuery,context:KnowledgeContext)=>Source[]|Promise<Source[]>,dispose?:()=>any}} KnowledgeProvider
 * @typedef {{send:(destination:string,text:string,context:Context)=>Promise<{sent:boolean}>}} Messaging
 * @typedef {{run:(action:string,input:unknown,context:Context)=>Promise<unknown>}} Automation
 * @typedef {{request:(endpoint:string,input:object,signal?:AbortSignal)=>Promise<unknown>}} HTTP
 * @typedef {{get:(key:string)=>any,set:(key:string,value:any)=>void,delete:(key:string)=>void}} Storage
 * @typedef {{id:string,capability:string,service:object,dispose?:()=>any}} Adapter
 * @typedef {{type:'module'|'tool'|'agent'|'handler',id:string,needs:string,provider?:string,optional:boolean}} Connection
 * @typedef {{agentId:string,message:string,conversationId?:string,externalId:string}} Inbound
 * @typedef {{id:string,identify:(externalId:string)=>Principal|undefined|Promise<Principal|undefined>,setup:(receive:(message:Inbound)=>Promise<any>)=>any,dispose?:()=>any}} Channel
 */

/** Stable codes cross boundaries. Details belong only in trusted diagnostics. */
export class ShellKitError extends Error {
  /**
   * Create an error with a code that programs can check and a message that
   * people can read.
   * @param {string} code - Short code, such as INVALID_INPUT.
   * @param {string} [detail] - Explanation for the developer.
   * @param {{cause?:unknown}} [options] - Original error for trusted logs. It can contain private details.
   */
  constructor(code, detail = code, options) {
    super(detail, options);
    this.code = code;
  }
}

// Only these framework categories can appear in history or transport responses.
// An extension's own code can contain private upstream identifiers.
const publicCodes = new Set([
  "AGENT_NOT_FOUND",
  "APPROVAL_EXPIRED",
  "APPROVAL_INVALID",
  "APPROVAL_MISMATCH",
  "APPROVAL_NOT_FOUND",
  "APPROVAL_REQUIRED",
  "CONVERSATION_BUSY",
  "DESTINATION_DENIED",
  "DUPLICATE_ACTION",
  "EVENT_DEPTH",
  "EVENT_NOT_FOUND",
  "EXECUTION_CANCELLED",
  "EXECUTION_FAILED",
  "EXECUTION_TIMEOUT",
  "INVALID_CONVERSATION",
  "INVALID_INPUT",
  "INVALID_OUTPUT",
  "ITERATION_LIMIT",
  "NOT_RUNNING",
  "PERMISSION_DENIED",
  "PROVIDER_ERROR",
  "PROVIDER_REJECTED",
  "STORAGE_ERROR",
  "TOOL_LIMIT",
  "TOOL_NOT_FOUND",
]);

/**
 * Choose an error code that is safe to show or save. Unknown errors become
 * EXECUTION_FAILED, because their text can be private.
 * @param {unknown} error - Any error.
 * @returns {string} Code without private details.
 */
export function publicErrorCode(error) {
  return error instanceof ShellKitError && publicCodes.has(error.code)
    ? error.code
    : "EXECUTION_FAILED";
}

/**
 * Stop with an error unless the condition is true.
 * @param {unknown} valid - Condition to check.
 * @param {string} [code] - Error code to use when the check fails.
 * @param {string} [detail] - Explanation for the developer.
 * @returns {asserts valid}
 */
export function ensure(valid, code = "INVALID_CONFIGURATION", detail) {
  if (!valid) throw new ShellKitError(code, detail);
}

/**
 * Name a block for an error message, even if its ID is missing.
 * @param {string} kind - Block type.
 * @param {any} block - Value from the host, which may be wrong.
 * @returns {string} Name such as "module reporting".
 */
export function blockName(kind, block) {
  return typeof block?.id === "string" ? kind + " " + block.id : kind;
}

/**
 * Run a check and put the block's name in front of its error message. Without
 * the name, it is hard to find which block is wrong.
 * @template T
 * @param {string} subject - Block or field being checked.
 * @param {()=>T} check - Check that may throw.
 * @returns {T} Result of the check.
 */
export function explain(subject, check) {
  try {
    return check();
  } catch (error) {
    if (!(error instanceof ShellKitError)) throw error;
    const reason = error.message === error.code ? "is invalid" : error.message;
    throw new ShellKitError(error.code, subject + ": " + reason);
  }
}

// Regular expressions are precise but hard to read, so errors add an example.
const patterns = {
  identifier: "^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$",
  // Tool IDs are also identifiers, so both patterns share a start and a length.
  toolId: "^(?=.{1,128}$)[a-zA-Z0-9][a-zA-Z0-9_-]*(\\.[a-zA-Z0-9_-]+)+$",
  // "agents." or "events." plus the name must be a valid permission, and must
  // differ from the general permission agents.invoke or events.publish.
  agentId: "^(?!invoke$)[a-zA-Z0-9][a-zA-Z0-9_.-]{0,120}$",
  eventType: "^(?!publish$)[a-zA-Z0-9][a-zA-Z0-9_.-]{0,120}$",
  version: "^(0|[1-9][0-9]*)([.](0|[1-9][0-9]*)){2}$",
};

/** @type {Record<string,string>} */
const patternHints = {
  [patterns.identifier]:
    "use letters, digits, dots, dashes or underscores, such as order-42",
  [patterns.toolId]:
    "use a dotted ID, such as math.double, that starts with a letter or digit and has up to 128 characters",
  [patterns.agentId]:
    "use up to 121 letters, digits, dots, dashes or underscores, such as sales-helper. The name invoke is reserved",
  [patterns.eventType]:
    "use up to 121 letters, digits, dots, dashes or underscores, such as order.created. The name publish is reserved",
  [patterns.version]: "use three numbers, such as 0.1.0",
};

/**
 * Turn one schema error into a helpful sentence. It adds the unexpected field
 * or the allowed values, which the schema library leaves out.
 * @param {import('ajv').ErrorObject} error - Error from the schema library.
 * @returns {string} Place and reason, without the rejected value.
 */
function describe({ instancePath, message, params }) {
  const detail =
    params.additionalProperty ??
    params.propertyName ??
    patternHints[params.pattern] ??
    params.allowedValues?.join(", ");

  return [instancePath, message, detail && "(" + detail + ")"]
    .filter(Boolean)
    .join(" ");
}

/**
 * Prepare a reusable check from a JSON Schema. Preparing it once is faster
 * than doing it for every call. Schemas with $async are refused, because their
 * result arrives later and a promise would look like a passed check.
 * @param {object} schema - JSON Schema written by a developer, never by a caller.
 * @returns {(value:unknown,code?:string)=>void} Function that throws if a value does not match.
 */
export function validator(schema) {
  try {
    const check = new Ajv({
      strict: true,
      ownProperties: true,
      addUsedSchema: false,
    }).compile(schema);

    ensure(
      !("$async" in check),
      "INVALID_CONFIGURATION",
      "asynchronous schemas are not supported. Remove $async",
    );

    return (value, code = "INVALID_CONFIGURATION") =>
      ensure(check(value), code, check.errors?.map(describe).join(", "));
  } catch (error) {
    throw new ShellKitError(
      "INVALID_CONFIGURATION",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/**
 * Describe an object with these fields. All fields are required unless you
 * list the required ones, and unknown fields are refused.
 * @param {Record<string,any>} properties - Schema of each field.
 * @param {string[]} [required] - Names of the required fields.
 * @returns {object} JSON Schema.
 */
export function fields(properties, required = Object.keys(properties)) {
  return { type: "object", properties, required, additionalProperties: false };
}

export const identifier = {
  type: "string",
  pattern: patterns.identifier,
};

export const label = { type: "string", minLength: 1, maxLength: 16000 };
// The query and result shapes are shared by the reference tool and fixture providers.
const nonblank = { ...label, pattern: "\\S" };

const sourceSchema = fields(
  {
    sourceId: identifier,
    title: nonblank,
    text: nonblank,
    collection: identifier,
    score: { type: "number" },
    url: label,
    metadata: { type: "object" },
  },
  ["sourceId", "title", "text", "collection"],
);

const maxMatches = 50;

export const knowledgeSchemas = {
  query: fields(
    {
      query: nonblank,
      collection: identifier,
      limit: { type: "integer", minimum: 1, maximum: maxMatches },
    },
    ["query", "collection"],
  ),
  results: { type: "array", items: sourceSchema, maxItems: maxMatches },
};

const checkSource = validator(sourceSchema);

/**
 * Check one search result. Links must use http or https and must not contain a
 * login. The link is never opened.
 * @param {Source} source - One search result.
 * @param {string} [code] - Error code to use when the check fails.
 */
export function validateSource(source, code = "INVALID_OUTPUT") {
  checkSource(source, code);
  if (source.url === undefined) return;
  ensure(
    /^https?:\/\/[^\s\\]+$/i.test(source.url) && URL.canParse(source.url),
    code,
  );

  const url = new URL(source.url);
  ensure(!url.username && !url.password, code);
}

const positive = { type: "integer", minimum: 1, maximum: 2147483647 };
const names = { type: "array", items: identifier, uniqueItems: true };

const requires = {
  type: "array",
  items: fields(
    {
      capability: identifier,
      optional: { type: "boolean" },
      methods: { ...names, minItems: 1 },
    },
    ["capability"],
  ),
};

const flag = { type: "boolean" },
  object = { type: "object" };

const principal = fields({ id: identifier, permissions: names });

// Turn a registered block on or off by ID.
const switches = {
  type: "object",
  propertyNames: identifier,
  additionalProperties: fields({ enabled: flag }, []),
};

export const checks = {
  principal: validator(principal),
  id: validator(identifier),
  configuration: validator(
    fields(
      {
        name: label,
        timezone: label,
        modules: {
          type: "object",
          propertyNames: identifier,
          additionalProperties: fields({ enabled: flag, config: object }, []),
        },
        agents: switches,
        channels: switches,
        retention: { ...positive, maximum: 100000 },
        approvalMs: positive,
        requireIndependentReviewer: flag,
        history: flag,
      },
      [],
    ),
  ),
  tool: validator(
    fields(
      {
        id: { ...identifier, pattern: patterns.toolId },
        name: label,
        description: label,
        inputSchema: object,
        outputSchema: object,
        requiredPermissions: { ...names, minItems: 1 },
        sideEffect: {
          enum: [
            "read-only",
            "internal-write",
            "external-communication",
            "financial",
            "destructive",
          ],
        },
        approval: flag,
        requires,
        timeoutMs: positive,
        retries: { type: "integer", minimum: 0, maximum: 3 },
        idempotent: flag,
        handler: {},
      },
      [
        "id",
        "name",
        "description",
        "inputSchema",
        "requiredPermissions",
        "sideEffect",
        "handler",
      ],
    ),
  ),
  module: validator(
    fields(
      {
        id: identifier,
        name: label,
        version: {
          type: "string",
          pattern: patterns.version,
        },
        description: label,
        requires,
        provides: names,
        configSchema: object,
        tools: { type: "array", items: object },
        events: {
          type: "array",
          items: fields(
            {
              type: { ...identifier, pattern: patterns.eventType },
              schema: object,
              version: positive,
            },
            ["type", "schema"],
          ),
        },
        eventHandlers: {
          type: "array",
          items: fields(
            {
              id: identifier,
              type: identifier,
              optional: { type: "boolean" },
              handler: {},
            },
            ["id", "type", "handler"],
          ),
        },
        schedules: {
          type: "array",
          items: fields(
            {
              id: identifier,
              intervalMs: positive,
              timeoutMs: positive,
              principal,
              handler: {},
            },
            ["id", "intervalMs", "principal", "handler"],
          ),
        },
        setup: {},
        dispose: {},
      },
      ["id", "name", "version"],
    ),
  ),
  agent: validator(
    fields(
      {
        id: { ...identifier, pattern: patterns.agentId },
        name: label,
        instructions: label,
        aiProvider: identifier,
        allowedTools: names,
        permissions: names,
        knowledgeCollections: names,
        model: object,
        limits: fields(
          {
            maxIterations: { ...positive, maximum: 100 },
            maxHistoryTurns: { type: "integer", minimum: 0, maximum: 100 },
            maxToolCalls: { type: "integer", minimum: 0, maximum: 100 },
            timeoutMs: positive,
          },
          [],
        ),
      },
      [
        "id",
        "name",
        "instructions",
        "aiProvider",
        "allowedTools",
        "permissions",
      ],
    ),
  ),
  event: validator(
    fields(
      {
        id: identifier,
        type: identifier,
        source: identifier,
        version: positive,
        causationId: identifier,
        data: {},
      },
      ["type", "data"],
    ),
  ),
  proposal: validator({
    oneOf: [
      fields({ type: { const: "final" }, text: label }),
      fields({ type: { const: "tool" }, tool: identifier, input: {} }),
    ],
  }),
  message: validator(label),
};
