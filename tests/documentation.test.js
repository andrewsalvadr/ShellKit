// Compare the guides with the code. Documentation that cannot be checked tends to drift.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";

const files = [".", "docs", "examples", ".github"].flatMap((root) =>
  readdirSync(root, { recursive: root !== ".", encoding: "utf8" })
    .filter((name) => name.endsWith(".md"))
    .map((name) => join(root, name)),
);

const guides = new Map(
  files.map((file) => [resolve(file), readFileSync(file, "utf8")]),
);

/**
 * List the section names GitHub generates for a page.
 * @param {string} text - Markdown source.
 */
function anchors(text) {
  const prose = text.replace(/```[\s\S]*?```/g, "");
  return [...prose.matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .trim()
      .replace(/\s/g, "-"),
  );
}

test("every local link reaches an existing file and section", () => {
  assert.ok(guides.size > 30);
  for (const [file, text] of guides) {
    const prose = text.replace(/```[\s\S]*?```/g, "");
    for (const [, link] of prose.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^https?:/.test(link)) continue;
      const [path, section] = link.split("#");
      const target = path ? resolve(dirname(file), path) : file;
      assert.ok(existsSync(target), file + " -> " + link);
      if (section)
        assert.ok(
          anchors(guides.get(target) ?? "").includes(section),
          file + " -> " + link,
        );
    }
  }
});

test("JavaScript samples parse and import only names that exist", async () => {
  let samples = 0;
  for (const [file, text] of guides) {
    for (const [, code] of text.matchAll(/```js\n([\s\S]*?)```/g)) {
      samples++;
      const { diagnostics } = ts.transpileModule(code, {
        reportDiagnostics: true,
        compilerOptions: { module: ts.ModuleKind.ESNext, allowJs: true },
        fileName: "sample.js",
      });

      assert.deepEqual(
        diagnostics?.map((item) => item.messageText),
        [],
        file + "\n" + code,
      );

      for (const [, names, source] of code.matchAll(
        /import \{([^}]+)\} from "(@shellkit\/[^"]+)"/g,
      )) {
        const exported = await import(source);
        for (const name of names.split(",").map((part) => part.trim()))
          if (name) assert.ok(name in exported, file + " imports " + name);
      }
    }
  }

  assert.ok(samples > 20);
});

test("every error code raised by the framework is documented", () => {
  const guide = readFileSync("docs/error-handling.md", "utf8");
  const missing = new Set();
  for (const name of ["contracts", "core", "http", "api", "sdk"]) {
    const root = "packages/" + name + "/src/";
    for (const file of readdirSync(root))
      for (const [, code] of readFileSync(root + file, "utf8").matchAll(
        /"([A-Z]+(?:_[A-Z]+)+|UNAUTHENTICATED)"/g,
      ))
        if (
          code !== "SHELLKIT_HISTORY" &&
          !new RegExp("\\b" + code + "\\b").test(guide)
        )
          missing.add(code);
  }

  assert.deepEqual([...missing], []);
});

test("every variable in .env.example is explained in a guide", () => {
  const text = [...guides.values()].join("\n");
  const example = readFileSync(".env.example", "utf8");
  for (const [, name] of example.matchAll(/^([A-Z_]+)=(.*)$/gm))
    assert.ok(text.includes(name), name);
  // A filled-in value could be a real credential.
  assert.doesNotMatch(example, /^[A-Z_]+=.+$/m);
});
