// Run finite examples and check local links in tracked documentation directories.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import assert from "node:assert/strict";
for (const file of readdirSync("examples")) {
  if (!file.endsWith(".js") || file === "api.js") continue;
  const output = execFileSync(process.execPath, ["examples/" + file], {
    encoding: "utf8",
    timeout: 15000,
  });
  if (file === "quick-start.js") assert.match(output, /Hello, Andrew!/);
  console.log("Passed", file);
}
for (const root of [".", "docs", ".github"]) {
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
