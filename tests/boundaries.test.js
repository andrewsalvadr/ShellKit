// Read real imports so package layers cannot quietly become tangled.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// Lower layers never import higher ones. Core in particular knows no transport or provider.
const allowed = {
  contracts: [],
  sdk: ["contracts"],
  core: ["contracts", "sdk"],
  api: ["contracts", "core"],
  http: ["contracts"],
  testing: ["contracts"],
  examples: ["contracts", "sdk"],
};

test("packages import only lower layers and declare every dependency they use", () => {
  assert.deepEqual(readdirSync("packages").sort(), Object.keys(allowed).sort());
  for (const [name, layers] of Object.entries(allowed)) {
    const root = "packages/" + name;
    const manifest = JSON.parse(readFileSync(root + "/package.json", "utf8"));
    const imported = new Set();
    for (const file of readdirSync(root + "/src")) {
      const source = readFileSync(root + "/src/" + file, "utf8");
      // Match both runtime imports and JSDoc import types.
      for (const [, path] of source.matchAll(
        /(?:from |import\(|import )["']([^"'\s]+)["']/g,
      )) {
        assert.ok(!path.startsWith("../"), root + " leaves its package");
        if (path.startsWith("./") || path.startsWith("node:")) continue;
        const [scope, part] = path.split("/");
        const dependency = scope.startsWith("@") ? scope + "/" + part : scope;
        assert.equal(path, dependency, root + " uses a private path");
        imported.add(dependency);
      }
    }

    const internal = [...imported]
      .filter((path) => path.startsWith("@shellkit/"))
      .map((path) => path.split("/")[1]);

    for (const layer of internal)
      assert.ok(layers.includes(layer), name + " imports " + layer);
    assert.deepEqual(
      [...imported].sort(),
      Object.keys(manifest.dependencies ?? {}).sort(),
      name + " dependencies differ from its imports",
    );
  }
});
