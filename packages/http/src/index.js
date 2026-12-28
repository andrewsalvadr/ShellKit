// Fixed-origin JSON client. Requests select trusted endpoint names, never URLs or headers.
import http from "node:http";
import https from "node:https";
import { lookup } from "node:dns";
import ipaddr from "ipaddr.js";
import {
  checks,
  ensure,
  explain,
  validator,
  ShellKitError,
} from "@shellkit/contracts";

/**
 * Block special networks including mapped IPv4 unless explicitly enabled.
 * @param {string} address - Numeric host.
 * @returns {boolean}
 */
function publicAddress(address) {
  return ipaddr.process(address).range() === "unicast";
}

// Requests that the same server may accept later. Every 5xx is also transient.
const transientStatuses = [408, 425, 429];

/**
 * Tools retry only PROVIDER_ERROR. Reserve it for failures that can resolve on
 * their own, so a rejected credential or a redirect is never sent again.
 * @param {number} status - Upstream HTTP status.
 * @returns {ShellKitError|undefined} Nothing for a 2xx response.
 */
function statusError(status) {
  if (status >= 200 && status < 300) return undefined;
  return new ShellKitError(
    status >= 500 || transientStatuses.includes(status)
      ? "PROVIDER_ERROR"
      : "PROVIDER_REJECTED",
  );
}

/**
 * Parse an accepted response, dropping credential fields. The company already
 * processed this request, so an unusable body is INVALID_OUTPUT and never retried.
 * @param {string} text - Complete response body.
 * @param {string} [token] - Credential that must never be reflected.
 * @returns {unknown} Filtered data.
 */
function parseJSON(text, token) {
  try {
    return JSON.parse(text, (key, value) => {
      if (/authorization|cookie|token|password|secret|api[-_]?key/i.test(key))
        return undefined;
      if (
        token &&
        (key.includes(token) ||
          (typeof value === "string" && value.includes(token)))
      )
        throw Error("Reflected credential");
      return value;
    });
  } catch {
    throw new ShellKitError("INVALID_OUTPUT");
  }
}

/**
 * Read a bounded JSON body without forwarding headers or reflected credentials.
 * @param {import('node:http').IncomingMessage} response - Upstream response.
 * @param {string} [token] - Credential that must never be reflected.
 * @returns {Promise<unknown>} Filtered data, or null for an empty success such as 204.
 */
async function readJSON(response, token) {
  const failure = statusError(response.statusCode ?? 0);
  if (failure) {
    response.destroy();
    throw failure;
  }
  const maxBytes = 1024 * 1024;
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > maxBytes) throw new ShellKitError("INVALID_OUTPUT");
    chunks.push(chunk);
  }
  return size ? parseJSON(Buffer.concat(chunks).toString(), token) : null;
}

/**
 * Check one fixed route.
 * @param {string} name - Endpoint name used by callers.
 * @param {any} route - Method, path and schema.
 */
function checkRoute(name, route) {
  checks.id(name);
  ensure(
    ["GET", "POST"].includes(route?.method),
    "INVALID_CONFIGURATION",
    "method must be GET or POST",
  );
  // Tool IDs use dots within a segment. Never allow URL dot segments.
  ensure(
    typeof route.path === "string" &&
      route.path.startsWith("/") &&
      !route.path.includes("//") &&
      route.path
        .split("/")
        .every(
          (segment) =>
            segment === "" ||
            /^[a-zA-Z0-9_-]+(?:[.][a-zA-Z0-9_-]+)*$/.test(segment),
        ),
    "INVALID_CONFIGURATION",
    "path must start with / and contain only plain segments, without a query",
  );
}

/**
 * Configure fixed routes at boot. Only loopback fixtures may use plaintext.
 * @param {{baseURL:string,endpoints:Record<string,{path:string,method:'GET'|'POST',schema:object}>,token?:string,allowPrivate?:boolean,timeoutMs?:number}} settings - Server-only settings.
 * @returns {import('@shellkit/contracts').HTTP} Restricted JSON service.
 */
export function httpService({
  baseURL,
  endpoints,
  token,
  allowPrivate = false,
  timeoutMs = 5000,
}) {
  const invalid = "INVALID_CONFIGURATION";
  ensure(
    URL.canParse(baseURL),
    invalid,
    "baseURL must be a complete URL, such as https://api.example.com",
  );
  ensure(
    typeof allowPrivate === "boolean",
    invalid,
    "allowPrivate must be true or false",
  );
  // A blank environment variable must not become an unauthenticated client.
  ensure(
    token === undefined ||
      (typeof token === "string" && /^[\x21-\x7e]+$/.test(token)),
    invalid,
    "token must be omitted or contain visible ASCII characters",
  );
  ensure(
    endpoints && typeof endpoints === "object",
    invalid,
    "endpoints must map names to { method, path, schema }",
  );
  const base = new URL(baseURL);
  const host = base.hostname.replace(/^\[|\]$/g, "");
  const local = allowPrivate && ["127.0.0.1", "::1"].includes(host);
  ensure(
    base.protocol === "https:" || (local && base.protocol === "http:"),
    invalid,
    "baseURL must use https. Plain http needs allowPrivate and the host 127.0.0.1 or [::1]",
  );
  // Do not print the URL here. It may contain the password being rejected.
  ensure(
    !base.username && !base.password && base.href === base.origin + "/",
    invalid,
    "baseURL must be an origin without a login, path or query. Put paths in endpoints",
  );
  ensure(
    Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 60000,
    invalid,
    "timeoutMs must be a whole number from 1 to 60000",
  );
  if (ipaddr.isValid(host))
    ensure(
      allowPrivate || publicAddress(host),
      invalid,
      "baseURL uses a private address. Set allowPrivate only for a trusted server",
    );
  const routes = new Map();
  for (const [name, route] of Object.entries(endpoints)) {
    explain("endpoint " + name, () => checkRoute(name, route));
    const check = explain("endpoint " + name + " schema", () =>
      validator(route.schema),
    );
    routes.set(name, { ...route, check });
  }
  return {
    /**
     * Validate arguments before opening a socket.
     * @param {string} endpoint - Fixed route key.
     * @param {object} input - JSON parameters.
     * @param {AbortSignal} [signal] - Cancellation.
     */
    async request(endpoint, input, signal) {
      const route = routes.get(endpoint);
      ensure(route, "DESTINATION_DENIED");
      route.check(input, "INVALID_INPUT");
      const url = new URL(route.path, base);
      const post = route.method === "POST";
      if (!post)
        for (const [key, value] of Object.entries(input)) {
          ensure(
            ["string", "number", "boolean"].includes(typeof value),
            "INVALID_INPUT",
          );
          url.searchParams.set(key, String(value));
        }
      const transport = url.protocol === "https:" ? https : http;
      const deadline = AbortSignal.timeout(timeoutMs);
      const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
      try {
        return await new Promise((resolve, reject) => {
          const req = transport.request(
            url,
            {
              method: route.method,
              signal: combined,
              agent: false,
              family: host.includes(":") ? 6 : 4,
              headers: {
                accept: "application/json",
                ...(post ? { "content-type": "application/json" } : {}),
                ...(token ? { authorization: "Bearer " + token } : {}),
              },
              // Validate the actual socket lookup to avoid a second, potentially changed resolution.
              lookup: (hostname, _options, callback) =>
                lookup(
                  hostname,
                  { all: false, family: 4 },
                  (error, address, family) => {
                    const denied =
                      !error && !allowPrivate && !publicAddress(address);
                    if (error || denied)
                      return callback(
                        error ?? new ShellKitError("DESTINATION_DENIED"),
                        " ",
                        4,
                      );
                    callback(null, address, family);
                  },
                ),
            },
            (response) => readJSON(response, token).then(resolve, reject),
          );
          req.on("error", reject);
          req.end(post ? JSON.stringify(input) : undefined);
        });
      } catch (error) {
        if (signal?.aborted) throw new ShellKitError("EXECUTION_CANCELLED");
        if (deadline.aborted) throw new ShellKitError("EXECUTION_TIMEOUT");
        if (error instanceof ShellKitError) throw error;
        // Socket and DNS errors can contain private host names, so only cause has them.
        throw new ShellKitError(
          "PROVIDER_ERROR",
          "request to endpoint " + endpoint + " failed. See cause",
          { cause: error },
        );
      }
    },
  };
}
