import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { loadNotionSyncEnv } from "../../src/phd-notion-sync/env.ts";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "datacore-notion-sync-env-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("loadNotionSyncEnv", () => {
  test("loads only supported local values and preserves non-empty process values", () => {
    const rootDir = tempDir();
    const envPath = join(rootDir, "docs", "phd-research", ".phd-notion-sync.env");
    mkdirSync(dirname(envPath), { recursive: true });
    writeFileSync(
      envPath,
      [
        "# operator-local credentials",
        'export NOTION_TOKEN="file-token"',
        "NOTION_DATABASE_ID='file-database'",
        "UNRELATED_SECRET=must-not-be-merged",
        "",
      ].join("\n"),
      "utf8",
    );
    const baseEnv = {
      DATACORE_PLATFORM_ROOT: rootDir,
      NOTION_TOKEN: "process-token",
      NOTION_DATABASE_ID: "",
      OTHER_SETTING: "kept",
    };

    const merged = loadNotionSyncEnv(baseEnv);

    expect(merged).toMatchObject({
      DATACORE_PLATFORM_ROOT: rootDir,
      NOTION_TOKEN: "process-token",
      NOTION_DATABASE_ID: "file-database",
      OTHER_SETTING: "kept",
    });
    expect(merged.UNRELATED_SECRET).toBeUndefined();
    expect(baseEnv.NOTION_DATABASE_ID).toBe("");
  });

  test("returns a copy of the environment when the optional local file is missing", () => {
    const baseEnv = { DATACORE_PLATFORM_ROOT: tempDir(), NOTION_TOKEN: "process-token" };

    const merged = loadNotionSyncEnv(baseEnv);

    expect(merged).toEqual(baseEnv);
    expect(merged).not.toBe(baseEnv);
  });
});
