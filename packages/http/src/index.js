// Fixed-origin JSON client. Requests select trusted endpoint names, never URLs or headers.
import http from "node:http";
import https from "node:https";
import { lookup } from "node:dns";
import ipaddr from "ipaddr.js";
import { checks, ensure, validator, ShellKitError } from "@shellkit/contracts";

/**
 * Block special networks including mapped IPv4 unless explicitly enabled.
 * @param {string} address - Numeric host.
 * @returns {boolean}
 */
function publicAddress(address) {
  return ipaddr.process(address).range() === "unicast";
}

/**
 * Read a bounded JSON body without forwarding headers or reflected credentials.
 * @param {import('node:http').IncomingMessage} response - Upstream response.
 * @param {string} [token] - Credential that must never be reflected.
 * @returns {Promise<unknown>} Filtered data. Errors are normalized by request.
 */
async function readJSON(response, token) {
  if (
    !response.statusCode ||
    response.statusCode < 200 ||
    response.statusCode >= 300
  ) {
    response.destroy();
    throw Error("Unexpected status");
  }
  const maxBytes = 1024 * 1024;
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > maxBytes) throw Error("Response too large");
    chunks.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString(), (key, value) => {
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
  return body;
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
  ensure(URL.canParse(baseURL) && typeof allowPrivate === "boolean");
  const base = new URL(baseURL);
  const host = base.hostname.replace(/^\[|\]$/g, "");
  const local = allowPrivate && ["127.0.0.1", "::1"].includes(host);
  ensure(base.protocol === "https:" || (local && base.protocol === "http:"));
  ensure(
    !base.username &&
      !base.password &&
      base.href === base.origin + "/" &&
      Number.isInteger(timeoutMs) &&
      timeoutMs > 0 &&
      timeoutMs <= 60000,
  );
  if (ipaddr.isValid(host)) ensure(allowPrivate || publicAddress(host));
  const routes = new Map();
  for (const [name, route] of Object.entries(endpoints)) {
    checks.id(name);
    ensure(
      ["GET", "POST"].includes(route.method) &&
        // Tool IDs use dots within a segment. Never allow URL dot segments.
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
    );
    routes.set(name, { ...route, check: validator(route.schema) });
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
                    if (error || (!allowPrivate && !publicAddress(address)))
                      return callback(error ?? Error("Denied"), " ", 4);
                    callback(null, address, family);
                  },
                ),
            },
            (response) => readJSON(response, token).then(resolve, reject),
          );
          req.on("error", reject);
          req.end(post ? JSON.stringify(input) : undefined);
        });
      } catch {
        throw new ShellKitError(
          signal?.aborted
            ? "EXECUTION_CANCELLED"
            : deadline.aborted
              ? "EXECUTION_TIMEOUT"
              : "PROVIDER_ERROR",
        );
      }
    },
  };
}
