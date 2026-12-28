// Place declarations beside the public entry of each workspace for npm pack.
import { cpSync, readdirSync } from "node:fs";
for (const name of readdirSync("packages"))
  cpSync("dist/" + name + "/src", "packages/" + name + "/dist", {
    recursive: true,
  });
