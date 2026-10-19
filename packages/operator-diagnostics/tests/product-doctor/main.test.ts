import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../../src/product-doctor/main.ts";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "datacore-product-doctor-cli-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

describe("product doctor CLI", () => {
  test("runs runtime-front-door mode with skipped expensive gates", async () => {
    const outDir = tempDir();
    const originalFetch = globalThis.fetch;
    const requests: string[] = [];
    const runtimeUrl = "http://runtime.test";
    globalThis.fetch = (async (input) => {
      const url = String(input);
      requests.push(url);
      return url === `${runtimeUrl}/ready`
        ? Response.json({ ok: true })
        : Response.json({ error: "not_found" }, { status: 404 });
    }) as typeof fetch;

    try {
      const exitCode = await main([
        "--out-dir", outDir,
        "--runtime-url", runtimeUrl,
        "--coordinator-url", "http://coordinator.test",
        "--gateway-url", "http://gateway.test",
        "--expected-mcp-url", `${runtimeUrl}/mcp`,
        "--skip-product-health",
        "--skip-client-audit",
      ]);

      expect(exitCode).toBe(0);
      expect(requests).toEqual([`${runtimeUrl}/ready`]);
      const summary = JSON.parse(readFileSync(join(outDir, "summary.json"), "utf8"));
      expect(summary.verdict).toBe("ready");
      expect(existsSync(join(outDir, "task-drafts.json"))).toBe(true);
      expect(existsSync(join(outDir, "support-bundle-scan.json"))).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
