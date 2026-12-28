// Optional HTTP boundary. Only the authenticator can assign a principal.
import Fastify from "fastify";
import swagger from "@fastify/swagger";
import rateLimit from "@fastify/rate-limit";
import cors from "@fastify/cors";
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { authorize } from "@shellkit/core";
import { ensure } from "@shellkit/contracts";
import { describeError, fail } from "./errors.js";
import { registerRoutes } from "./routes.js";
/**
 * @typedef {import('@shellkit/contracts').Principal} Principal
 * @typedef {{authenticate:(header?:string)=>Principal|undefined|Promise<Principal|undefined>,origins?:string[],requestsPerMinute?:number,trustedProxies?:string[]}} ApiSettings
 */

/**
 * Local bearer lookup.
 * @param {Map<string,Principal>} identities - Server-held opaque token map.
 * @returns {(header?:string)=>Principal|undefined}
 */
export function bearer(identities) {
  return (header) => {
    // HTTP authentication schemes are case-insensitive. Tokens are not.
    const token = /^Bearer (\S+)$/i.exec(header ?? "")?.[1];
    return token === undefined ? undefined : identities.get(token);
  };
}

/**
 * Accept only the exact form a browser sends, such as https://app.example.org.
 * A trailing slash or path would never match and would hide a setup mistake.
 * @param {unknown} origin - Host setting.
 * @returns {boolean}
 */
function isExactOrigin(origin) {
  return (
    typeof origin === "string" &&
    /^https?:/.test(origin) &&
    URL.canParse(origin) &&
    new URL(origin).origin === origin
  );
}

/**
 * Accept an IP address or a CIDR range such as 10.0.0.0/8.
 * @param {unknown} proxy - Host setting.
 * @returns {boolean} False for a range covering every address.
 */
function isProxyAddress(proxy) {
  if (typeof proxy !== "string") return false;
  const [address, prefix, ...rest] = proxy.split("/");
  const version = isIP(address);
  if (!version || rest.length) return false;
  if (prefix === undefined) return true;
  const bits = /^[0-9]{1,3}$/.test(prefix) ? Number(prefix) : 0;
  return bits >= 1 && bits <= (version === 4 ? 32 : 128);
}

/**
 * Fail at startup instead of silently running with a weaker setting.
 * @param {ApiSettings} settings - Host settings with defaults applied.
 */
function checkSettings({
  authenticate,
  origins,
  requestsPerMinute,
  trustedProxies,
}) {
  /** @type {[boolean,string][]} */
  const rules = [
    [typeof authenticate === "function", "authenticate must be a function"],
    [
      Array.isArray(origins) && origins.every(isExactOrigin),
      "origins must list exact origins such as https://app.example.org",
    ],
    [
      Number.isInteger(requestsPerMinute) && Number(requestsPerMinute) > 0,
      "requestsPerMinute must be a positive integer",
    ],
    [
      Array.isArray(trustedProxies) && trustedProxies.every(isProxyAddress),
      "trustedProxies must list IP addresses or CIDR ranges",
    ],
  ];
  for (const [valid, message] of rules)
    ensure(valid, "INVALID_CONFIGURATION", message);
}

/**
 * Create the HTTP server with bounded requests and safe framework errors.
 * @param {string[]} trustedProxies - Peers whose X-Forwarded-For header is believed.
 * @returns {import('fastify').FastifyInstance}
 */
function createServer(trustedProxies) {
  return Fastify({
    bodyLimit: 65536,
    // Limit how long a client may take to send its request. Handlers use the
    // runtime's own deadlines.
    requestTimeout: 30000,
    // Let requests still arriving during shutdown reach the runtime. It refuses
    // them with NOT_RUNNING in the standard envelope.
    return503OnClosing: false,
    trustProxy: trustedProxies.length ? trustedProxies : false,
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
}

/**
 * Build an authenticated API around a started runtime. Closing the server stops the runtime.
 * @param {ReturnType<import('@shellkit/core').createShellKit>} shell - Public facade.
 * @param {ApiSettings} settings - Explicit authentication, browser origins, limits and proxies.
 * @returns {Promise<import('fastify').FastifyInstance>} Call listen with an explicit host, then close.
 */
export async function createApi(
  shell,
  { authenticate, origins = [], requestsPerMinute = 60, trustedProxies = [] },
) {
  checkSettings({ authenticate, origins, requestsPerMinute, trustedProxies });
  const app = createServer(trustedProxies);
  await app.register(swagger, {
    openapi: {
      info: { title: "ShellKit", version: "0.1.0" },
      components: {
        securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } },
      },
      security: [{ bearerAuth: [] }],
    },
  });
  await app.register(cors, { origin: origins.length ? [...origins] : false });
  await app.register(rateLimit, {
    global: false,
    max: requestsPerMinute,
    timeWindow: 60000,
  });
  // Count every request before authentication. Otherwise failed logins and
  // unknown routes would never use up the limit.
  app.addHook("onRequest", app.rateLimit());
  const users = new WeakMap();
  app.addHook("onRequest", async (request) => {
    const principal = await authenticate(request.headers.authorization);
    ensure(principal, "UNAUTHENTICATED");
    authorize(principal, []);
    // Body parsing can yield while the host refreshes its account cache.
    users.set(request, structuredClone(principal));
  });
  // Refuse new work as soon as closing begins. Fastify limits how long preClose
  // may take, so wait for admitted work and report cleanup errors in onClose.
  /** @type {Promise<void>|undefined} */
  let stopping;
  app.addHook("preClose", async () => {
    stopping = shell.stop();
    stopping.catch(() => {});
  });
  app.addHook("onClose", async () => stopping);
  app.setErrorHandler((error, request, reply) => {
    const { status, code } = describeError(error);
    fail(request, reply, status, code);
  });
  app.setNotFoundHandler((request, reply) =>
    fail(request, reply, 404, "NOT_FOUND"),
  );
  registerRoutes(app, shell, (request) => users.get(request));
  await app.ready();
  return app;
}
