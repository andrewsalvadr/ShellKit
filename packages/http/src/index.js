// Client for a company's JSON API. It can only send the requests that the host listed in advance.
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
 * Tell whether an address is on the public internet. Private and local
 * addresses are refused by default, so ShellKit cannot be tricked into calling
 * internal systems.
 * @param {string} address - IP address.
 * @returns {boolean} True for a public address.
 */
function publicAddress(address) {
  return ipaddr.process(address).range() === "unicast";
}

// Requests that the same server may accept later. Every 5xx is also transient.
const transientStatuses = [408, 425, 429];

/**
 * Choose the error for a reply status. Only problems that may solve themselves
 * can be retried. A wrong password, for example, is never sent again.
 * @param {number} status - HTTP status of the reply.
 * @returns {ShellKitError|undefined} Error, or nothing for a successful reply.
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
 * Read the JSON of a successful reply and remove fields that look like
 * passwords. The company has already handled the request, so a broken reply is
 * not retried.
 * @param {string} text - Complete reply text.
 * @param {string} [token] - Our own credential, which must not appear in the reply.
 * @returns {unknown} Cleaned data.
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
 * Read a reply with a size limit. Reply headers are never passed on.
 * @param {import('node:http').IncomingMessage} response - Reply from the company.
 * @param {string} [token] - Our own credential, which must not appear in the reply.
 * @returns {Promise<unknown>} Cleaned data, or null for an empty reply.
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
 * Check one named request from the settings.
 * @param {string} name - Name that tools use for this request.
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
          (/** @type {string} */ segment) =>
            segment === "" ||
            /^[a-zA-Z0-9_-]+(?:[.][a-zA-Z0-9_-]+)*$/.test(segment),
        ),
    "INVALID_CONFIGURATION",
    "path must start with / and contain only plain segments, without a query",
  );
}

/**
 * Create a client for one company API. Tools can only choose from the named
 * requests listed here. They can never choose an address.
 * @param {{baseURL:string,endpoints:Record<string,{path:string,method:'GET'|'POST',schema:object}>,token?:string,allowPrivate?:boolean,timeoutMs?:number}} settings - Address, named requests, credential and time limit.
 * @returns {import('@shellkit/contracts').HTTP} Client with a request function.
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
     * Send one named request and return its JSON.
     * @param {string} endpoint - Name of the request.
     * @param {object} input - Data to send.
     * @param {AbortSignal} [signal] - Cancels the request.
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
