import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDocCommands } from "../../src/doc-guards/doc-commands";

function tempRoot(): string {
  const root = join(tmpdir(), `datacore-doc-commands-${crypto.randomUUID()}`);
  mkdirSync(root, { recursive: true });
  return root;
}

describe("doc command guard", () => {
  test("catches missing bun scripts and script files outside code fences", () => {
    const root = tempRoot();
    try {
      mkdirSync(join(root, "docs"), { recursive: true });
      mkdirSync(join(root, "scripts"), { recursive: true });
      writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { ok: "true" } }), "utf8");
      writeFileSync(join(root, "scripts", "exists.sh"), "#!/usr/bin/env bash\n", "utf8");
      writeFileSync(join(root, "docs", "guide.md"), "`bun run ok` `bun run missing` `bash scripts/exists.sh` `scripts/missing.sh`\n```\n`bun run ignored`\n```\n", "utf8");

      expect(checkDocCommands(root)).toEqual([
        "docs/guide.md:1: bun run missing -- not found in any package.json scripts",
        "docs/guide.md:1: scripts/missing.sh -- file does not exist",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
