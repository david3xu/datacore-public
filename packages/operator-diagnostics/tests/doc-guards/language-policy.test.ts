import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkLanguagePolicy } from "../../src/doc-guards/language-policy";

function tempRoot(): string {
  const root = join(tmpdir(), `datacore-language-policy-${crypto.randomUUID()}`);
  mkdirSync(root, { recursive: true });
  return root;
}

describe("language policy guard", () => {
  test("rejects committed Python product files while ignoring local/generated directories", () => {
    const root = tempRoot();
    try {
      mkdirSync(join(root, "scripts"), { recursive: true });
      mkdirSync(join(root, ".tmp"), { recursive: true });
      mkdirSync(join(root, "node_modules", "pkg"), { recursive: true });
      writeFileSync(join(root, "scripts", "bad.py"), "print('no')\n", "utf8");
      writeFileSync(join(root, ".tmp", "scratch.py"), "print('ok')\n", "utf8");
      writeFileSync(join(root, "node_modules", "pkg", "dependency.py"), "print('ok')\n", "utf8");

      const failures = checkLanguagePolicy(root);
      expect(failures).toContain("Unexpected Python files:");
      expect(failures).toContain("scripts/bad.py");
      expect(failures).not.toContain(".tmp/scratch.py");
      expect(failures).not.toContain("node_modules/pkg/dependency.py");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("accepts repositories without maintained Python files", () => {
    const root = tempRoot();
    try {
      mkdirSync(join(root, "scripts"), { recursive: true });
      writeFileSync(join(root, "scripts", "ok.ts"), "export {};\n", "utf8");

      expect(checkLanguagePolicy(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
