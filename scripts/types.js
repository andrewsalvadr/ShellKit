// Generate declarations and place them beside each workspace's public entry for npm pack.
import { execFileSync } from "node:child_process";
import { cpSync, readdirSync, rmSync } from "node:fs";

// Remove earlier output first. A renamed source file would otherwise leave its
// old declaration behind, and npm pack would ship it.
rmSync("dist", { recursive: true, force: true });
execFileSync(
  process.execPath,
  ["node_modules/typescript/bin/tsc", "-p", "tsconfig.types.json"],
  { stdio: "inherit" },
);
for (const name of readdirSync("packages")) {
  const target = "packages/" + name + "/dist";
  rmSync(target, { recursive: true, force: true });
  cpSync("dist/" + name + "/src", target, { recursive: true });
}
