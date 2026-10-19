import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isSensitivePath } from "../../src/sensitivity.ts";
import { verifyTarGzBundle } from "../../src/support-bundle.ts";
import { writeBundle } from "../../src/product-doctor/support-bundle.ts";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "datacore-product-doctor-bundle-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

describe("product doctor support bundle", () => {
  test("classifies sensitive names but allows examples", () => {
    expect(isSensitivePath("generated/client-tokens.env")).toBe(true);
    expect(isSensitivePath("runtime-data/events.jsonl")).toBe(true);
    expect(isSensitivePath(".env.example")).toBe(false);
    expect(isSensitivePath("deploy/compose/.env.example")).toBe(false);
  });

  test("writes sanitized bundle and excludes sensitive paths", () => {
    const outDir = tempDir();
    mkdirSync(join(outDir, "logs"), { recursive: true });
    writeFileSync(join(outDir, "summary.json"), JSON.stringify({ verdict: "ready" }), "utf8");
    writeFileSync(join(outDir, "events.jsonl"), "{}\n", "utf8");
    writeFileSync(join(outDir, "safe.log"), "all good\n", "utf8");
    writeFileSync(join(outDir, "client-tokens.env"), "TOKEN=should-not-ship\n", "utf8");

    const bundle = writeBundle(outDir);
    const [ok, problems] = verifyTarGzBundle(bundle);

    expect(ok).toBe(true);
    expect(problems).toEqual([]);
    expect(readFileSync(bundle).byteLength).toBeGreaterThan(0);
  });
});
