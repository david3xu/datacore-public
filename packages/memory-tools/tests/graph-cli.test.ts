import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { stubRuntimeFetch, type RuntimeFetchStub } from "./helpers/runtime-fetch.ts";
import { main as bridgeMain } from "../graph-bridge-extractor.ts";
import { main as typescriptMain } from "../graph-typescript-extractor.ts";

const tempDirs: string[] = [];
const runtimes: RuntimeFetchStub[] = [];
const originalConsoleLog = console.log;
const originalConsoleError = console.error;

afterEach(() => {
  console.log = originalConsoleLog;
  console.error = originalConsoleError;
  for (const runtime of runtimes.splice(0)) runtime.restore();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { force: true, recursive: true });
  }
});

function makeProject(): string {
  const dir = mkdtempSync(join(tmpdir(), "dc-graph-cli-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "docs"), { recursive: true });
  return dir;
}

function captureConsole(): { stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  console.log = (...args: unknown[]) => {
    stdout.push(args.map((value) => String(value)).join(" "));
  };
  console.error = (...args: unknown[]) => {
    stderr.push(args.map((value) => String(value)).join(" "));
  };
  return { stdout, stderr };
}

function startGraphRuntime(): string {
  const seen = new Set<string>();
  const runtime = stubRuntimeFetch(({ body: rawBody }) => {
    const body = rawBody as Record<string, unknown>;
    const params = body.params as Record<string, unknown>;
    const args = (params.arguments ?? {}) as Record<string, unknown>;
    const key = JSON.stringify(args);
    const inserted = !seen.has(key);
    seen.add(key);
    return Response.json({
      id: body.id ?? 1,
      jsonrpc: "2.0",
      result: {
        content: [{
          text: JSON.stringify({
            event: {
              content: String(args.content),
              context: {
                ...(args.context && typeof args.context === "object" && !Array.isArray(args.context)
                  ? args.context as Record<string, unknown>
                  : {}),
                graph_identity_key: `sha256:${seen.size}`,
              },
              event_id: `123e4567-e89b-42d3-a456-4266141740${seen.size.toString().padStart(2, "0")}`,
              project: String(args.project),
              source: String(args.source),
              timestamp: `2026-05-10T10:${seen.size.toString().padStart(2, "0")}:00.000Z`,
              type: String(args.type),
            },
            front_door_action: String(params.name),
            graph_identity_key: `sha256:${seen.size}`,
            inserted,
          }),
          type: "text",
        }],
        structuredContent: {
          event: {
            content: String(args.content),
            context: {
              ...(args.context && typeof args.context === "object" && !Array.isArray(args.context)
                ? args.context as Record<string, unknown>
                : {}),
              graph_identity_key: `sha256:${seen.size}`,
            },
            event_id: `123e4567-e89b-42d3-a456-4266141740${seen.size.toString().padStart(2, "0")}`,
            project: String(args.project),
            source: String(args.source),
            timestamp: `2026-05-10T10:${seen.size.toString().padStart(2, "0")}:00.000Z`,
            type: String(args.type),
          },
          front_door_action: String(params.name),
          graph_identity_key: `sha256:${seen.size}`,
          inserted,
        },
      },
    });
  });
  runtimes.push(runtime);
  return runtime.url;
}

describe("graph extractor CLIs", () => {
  test("TypeScript extractor CLI emits deterministic scan output", async () => {
    const projectRoot = makeProject();
    writeFileSync(join(projectRoot, "src/a.ts"), 'import { b } from "./b";\n', "utf8");
    writeFileSync(join(projectRoot, "src/b.ts"), "export const b = 1;\n", "utf8");
    const { stdout, stderr } = captureConsole();

    const exitCode = await typescriptMain([
      "--project", "project-a",
      "--project-root", projectRoot,
      "--root", join(projectRoot, "src"),
    ]);

    expect(exitCode).toBe(0);
    expect(stderr).toEqual([]);
    const payload = JSON.parse(stdout.join("\n")) as {
      extractor: string;
      extraction: { nodes: unknown[]; edges: unknown[] };
    };
    expect(payload.extractor).toBe("typescript");
    expect(payload.extraction.nodes).toHaveLength(2);
    expect(payload.extraction.edges).toHaveLength(1);
  });

  test("bridge extractor CLI derives doc-to-code bridges from real project files", async () => {
    const projectRoot = makeProject();
    writeFileSync(join(projectRoot, "docs/guide.md"), "See [graph service](../src/a.ts).\n", "utf8");
    writeFileSync(join(projectRoot, "src/a.ts"), "export const a = 1;\n", "utf8");
    const { stdout, stderr } = captureConsole();

    const exitCode = await bridgeMain([
      "--project", "project-a",
      "--project-root", projectRoot,
      "--markdown-root", join(projectRoot, "docs"),
      "--code-root", join(projectRoot, "src"),
    ]);

    expect(exitCode).toBe(0);
    expect(stderr).toEqual([]);
    const payload = JSON.parse(stdout.join("\n")) as {
      extractor: string;
      extraction: { edges: Array<{ context: { to_node_id: string } }> };
    };
    expect(payload.extractor).toBe("bridge");
    expect(payload.extraction.edges).toEqual([
      expect.objectContaining({
        context: expect.objectContaining({
          to_node_id: "code:file:src/a.ts",
        }),
      }),
    ]);
  });

  test("TypeScript extractor CLI writeback is idempotent across repeated runs", async () => {
    const projectRoot = makeProject();
    writeFileSync(join(projectRoot, "src/a.ts"), 'import { b } from "./b";\n', "utf8");
    writeFileSync(join(projectRoot, "src/b.ts"), "export const b = 1;\n", "utf8");
    const runtimeUrl = startGraphRuntime();

    const firstCapture = captureConsole();
    const firstExit = await typescriptMain([
      "--project", "project-a",
      "--project-root", projectRoot,
      "--root", join(projectRoot, "src"),
      "--write-runtime",
      "--runtime-url", runtimeUrl,
      "--token", "graph-token",
    ]);

    const secondCapture = captureConsole();
    const secondExit = await typescriptMain([
      "--project", "project-a",
      "--project-root", projectRoot,
      "--root", join(projectRoot, "src"),
      "--write-runtime",
      "--runtime-url", runtimeUrl,
      "--token", "graph-token",
    ]);

    expect(firstExit).toBe(0);
    expect(secondExit).toBe(0);
    const firstPayload = JSON.parse(firstCapture.stdout.join("\n")) as { writeback: { attempted: number; inserted: number; skipped: number } };
    const secondPayload = JSON.parse(secondCapture.stdout.join("\n")) as { writeback: { attempted: number; inserted: number; skipped: number } };
    expect(firstPayload.writeback).toMatchObject({
      attempted: 3,
      inserted: 3,
      skipped: 0,
    });
    expect(secondPayload.writeback).toMatchObject({
      attempted: 3,
      inserted: 0,
      skipped: 3,
    });
  });
});
