// Optional REST API. Other programs can use ShellKit over HTTP after a login check.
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
 * Create a simple login check for local development. It looks up a token and
 * returns the caller it belongs to.
 * @param {Map<string,Principal>} identities - Known tokens and their callers.
 * @returns {(header?:string)=>Principal|undefined} Function for the authenticate setting.
 */
export function bearer(identities) {
  return (header) => {
    // HTTP authentication schemes are case-insensitive. Tokens are not.
    const token = /^Bearer (\S+)$/i.exec(header ?? "")?.[1];
    return token === undefined ? undefined : identities.get(token);
  };
}

/**
 * Check a website address such as https://app.example.org. A trailing slash is
 * refused, because browsers never send one and the setting would silently not
 * work.
 * @param {unknown} origin - Value from the host settings.
 * @returns {boolean} True if the address can match a browser.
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
 * Check an IP address or a range such as 10.0.0.0/8.
 * @param {unknown} proxy - Value from the host settings.
 * @returns {boolean} False for other text and for a range that covers every address.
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
 * Stop at startup if a setting is wrong, instead of running with less
 * protection.
 * @param {ApiSettings} settings - Settings with the defaults filled in.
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
 * Create the web server with limits for body size and request time.
 * @param {string[]} trustedProxies - Proxies that may report the real client address.
 * @returns {import('fastify').FastifyInstance} Web server without routes.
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
    /** Give each request a new ID. An ID sent by the client is ignored. */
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
 * Create a REST API for a started runtime. Every request needs a login.
 * Closing the server also stops the runtime.
 * @param {ReturnType<import('@shellkit/core').createShellKit>} shell - Started ShellKit runtime.
 * @param {ApiSettings} settings - Login check, allowed websites, request limit and proxies.
 * @returns {Promise<import('fastify').FastifyInstance>} Web server that is ready for listen().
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
