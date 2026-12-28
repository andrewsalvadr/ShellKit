// Pack all packages, install them in a temporary project and check that they work there. Nothing
// is published.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "shellkit-consumer-"));

/**
 * Reuse the versions cached by npm ci. Replace workspace links with local
 * archives so a missing export cannot accidentally resolve to repository source.
 * @param {Array<{name:string,filename:string,integrity:string}>} archives - npm pack results.
 */
function prepareConsumer(archives) {
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  const packages = lock.packages;
  const { typescript, "@types/node": nodeTypes } = packages[""].devDependencies;
  const manifest = {
    name: "shellkit-consumer",
    version: "1.0.0",
    private: true,
    type: "module",
    dependencies: {},
    devDependencies: { typescript, "@types/node": nodeTypes },
  };

  for (const { name, filename, integrity } of archives) {
    const target = "node_modules/" + name;
    const workspace = packages[target].resolved;
    const resolved = "file:" + filename;
    manifest.dependencies[name] = resolved;
    // A workspace can have its own dependency version below its package directory.
    for (const key of Object.keys(packages)) {
      if (key === workspace || key.startsWith(workspace + "/")) {
        packages[target + key.slice(workspace.length)] = packages[key];
        delete packages[key];
      }
    }

    Object.assign(packages[target], { resolved, integrity });
  }

  packages[""] = manifest;
  assert(
    !Object.values(packages).some((entry) => entry.link),
    "Unexpected workspace link",
  );

  writeFileSync(join(directory, "package.json"), JSON.stringify(manifest));
  writeFileSync(
    join(directory, "package-lock.json"),
    JSON.stringify({ ...lock, name: manifest.name, version: manifest.version }),
  );

  copyFileSync("tests/consumer.ts", join(directory, "consumer.ts"));
  copyFileSync("examples/quick-start.js", join(directory, "quick-start.js"));
}

try {
  const archives = JSON.parse(
    execFileSync(
      "npm",
      ["pack", "--workspaces", "--json", "--pack-destination", directory],
      { encoding: "utf8" },
    ),
  );

  for (const archive of archives) {
    const paths = archive.files.map((file) => file.path);
    for (const required of ["LICENSE", "src/index.js", "dist/index.d.ts"])
      assert(paths.includes(required), archive.name + " missing " + required);
  }

  prepareConsumer(archives);
  const options = { cwd: directory, stdio: "inherit", timeout: 60000 };
  execFileSync(
    "npm",
    ["ci", "--offline", "--ignore-scripts", "--no-audit", "--no-fund"],
    options,
  );

  execFileSync(process.execPath, ["quick-start.js"], options);
  execFileSync(
    process.execPath,
    [
      "node_modules/typescript/bin/tsc",
      "--strict",
      "--module",
      "nodenext",
      "--target",
      "es2022",
      "consumer.ts",
    ],
    options,
  );

  execFileSync(process.execPath, ["consumer.js"], options);
  console.log("Installed and exercised", archives.length, "packed workspaces");
} finally {
  // Only remove this run's private scratch directory.
  rmSync(directory, { recursive: true, force: true });
}
