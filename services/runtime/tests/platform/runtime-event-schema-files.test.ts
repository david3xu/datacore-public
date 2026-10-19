import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  listFilesRecursive,
  loadRuntimeEventSchemaFiles,
} from "../../scripts/runtime-event-schema-files.ts";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "runtime-event-schema-files-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { force: true, recursive: true });
  }
});

describe("Runtime event schema generation inputs", () => {
  test("rejects a missing authoritative source directory", () => {
    const root = createTempDir();
    const sourceDir = join(root, "missing");

    expect(() => loadRuntimeEventSchemaFiles(sourceDir, join(root, "generated")))
      .toThrow(`Runtime event schema source directory is missing: ${sourceDir}`);
  });

  test("rejects an existing source directory with no JSON schemas", () => {
    const root = createTempDir();
    const sourceDir = join(root, "source");
    mkdirSync(sourceDir);
    writeFileSync(join(sourceDir, "README.md"), "schemas live elsewhere");

    expect(() => loadRuntimeEventSchemaFiles(sourceDir, join(root, "generated")))
      .toThrow(`Runtime event schema source directory contains no JSON schemas: ${sourceDir}`);
  });

  test("loads nested source schemas in stable order and leaves missing output scans empty", () => {
    const root = createTempDir();
    const sourceDir = join(root, "source");
    const packageDir = join(root, "generated");
    mkdirSync(join(sourceDir, "nested"), { recursive: true });
    writeFileSync(join(sourceDir, "z.json"), "{\"name\":\"z\"}\n");
    writeFileSync(join(sourceDir, "nested", "a.json"), "{\"name\":\"a\"}\n");
    writeFileSync(join(sourceDir, "notes.md"), "ignored");

    const files = loadRuntimeEventSchemaFiles(sourceDir, packageDir);
    expect(files).toEqual([
      {
        absolutePath: join(packageDir, "nested", "a.json"),
        content: "{\"name\":\"a\"}\n",
      },
      {
        absolutePath: join(packageDir, "z.json"),
        content: "{\"name\":\"z\"}\n",
      },
    ]);
    expect(listFilesRecursive(join(root, "not-generated-yet"))).toEqual([]);
  });
});
