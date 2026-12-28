// Run finite examples and check local links in tracked documentation directories.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import assert from "node:assert/strict";
const guide = readFileSync("examples/README.md", "utf8");
for (const file of readdirSync("examples")) {
  if (file.endsWith(".js"))
    assert(
      guide.includes("(" + file + ")"),
      file + " is missing from the guide",
    );
  if (!file.endsWith(".js") || file === "api.js") continue;
  const output = execFileSync(process.execPath, ["examples/" + file], {
    encoding: "utf8",
    timeout: 15000,
  });
  if (file === "quick-start.js") assert.match(output, /Hello, Andrew!/);
  console.log("Passed", file);
}
/** Start the REST example on a free port, call it once and stop it. */
async function checkServer() {
  const token = "smoke-test";
  const server = spawn(process.execPath, ["examples/api.js"], {
    env: { ...process.env, SHELLKIT_TOKEN: token, PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 15000,
  });
  const exit = once(server, "exit");
  try {
    const url = await Promise.race([
      once(server.stdout, "data").then(([line]) => String(line).trim()),
      exit.then(() => assert.fail("api.js stopped before listening")),
    ]);
    const response = await fetch(url + "/api/v1/health", {
      headers: { authorization: "Bearer " + token },
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
  } finally {
    server.kill("SIGTERM");
  }
  assert.deepEqual(await exit, [0, null]);
  console.log("Passed api.js");
}
await checkServer();
for (const root of [".", "docs", "examples", ".github"]) {
  for (const file of readdirSync(root, {
    recursive: root !== ".",
    encoding: "utf8",
  })) {
    if (!file.endsWith(".md")) continue;
    const path = resolve(root, file);
    for (const [, link] of readFileSync(path, "utf8").matchAll(
      /\]\(([^)]+)\)/g,
    )) {
      if (!/^(https?:|#)/.test(link))
        assert(
          existsSync(resolve(dirname(path), link.split("#")[0])),
          path + " -> " + link,
        );
    }
  }
}
console.log("Local Markdown links passed");
// Execute the three README sections together, exactly as a new user would.
const snippets = [
  ...readFileSync("README.md", "utf8").matchAll(/```js\n([\s\S]*?)```/g),
];
assert.equal(snippets.length, 3);
const demo = execFileSync(process.execPath, ["--input-type=module"], {
  input: snippets.map((match) => match[1]).join("\n"),
  encoding: "utf8",
});
assert.match(demo, /result: 12/);
assert.match(demo, /\n12\n/);
const spec = JSON.parse(
  execFileSync(process.execPath, ["scripts/openapi.js"], { encoding: "utf8" }),
);
assert.equal(Object.keys(spec.paths).length, 11);
console.log("README example and OpenAPI passed");
