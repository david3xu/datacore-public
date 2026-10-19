import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "bun:test";

const scriptPath = join(import.meta.dir, "../../scripts/relevance-projection.ts");

test("relevance projection requires a per-agent Runtime bearer token", async () => {
  const proc = Bun.spawn([
    process.execPath,
    "run",
    scriptPath,
    "status",
    "--runtime-url=http://127.0.0.1:1",
    `--output=${join(tmpdir(), "relevance-projection-token-test.json")}`,
  ], {
    cwd: join(import.meta.dir, "../.."),
    env: {
      PATH: process.env.PATH ?? "",
      DATACORE_HTTP_API_KEY: "legacy-only-test-key",
    },
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  expect(code).toBe(2);
  expect(stdout).toBe("");
  expect(stderr).toContain("DATACORE_RUNTIME_BEARER_TOKEN");
  expect(stderr).not.toContain("DATACORE_HTTP_API_KEY");
});
