import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_DASHBOARD_HOST,
  DEFAULT_DASHBOARD_PORT,
  DEFAULT_STATUS_TIMEOUT_MS,
  ENV_DASHBOARD_BUNDLE_DIR,
  ENV_DASHBOARD_HOST,
  ENV_DASHBOARD_PORT,
  ENV_DASHBOARD_STATIC_DIR,
  ENV_DASHBOARD_STATUS_TIMEOUT_MS,
  HTTP_BAD_REQUEST,
  HTTP_GATEWAY_TIMEOUT,
  HTTP_INTERNAL,
  HTTP_METHOD_NOT_ALLOWED,
  HTTP_NOT_FOUND,
  HTTP_OK,
  ROUTE_API_GRAPH,
  ROUTE_API_GRAPH_STREAM,
  STATIC_DIR_NAME,
  STATUS_EXIT_CODE_HAS_UNRESOLVABLE_BLOCKER,
  STATUS_EXIT_CODE_OK,
  STATUS_EXIT_CODE_RUNTIME_UNREACHABLE,
  STATUS_EXIT_CODE_USAGE_ERROR,
  STATUS_SCRIPT_RELATIVE,
  handleRequest,
  invokeStatus,
  mimeForPath,
  parseRequest,
  resolveConfig,
  resolveStaticPath,
  type DashboardConfig,
  type SpawnedStatus,
  type StatusSpawner,
} from "./dashboard-server.ts";

const tempDirs: string[] = [];
const originalEnvDashboardBundleDir = process.env[ENV_DASHBOARD_BUNDLE_DIR];
const originalEnvHttpPort = process.env.DATACORE_HTTP_PORT;
const originalEnvRuntimeUrl = process.env.DATACORE_RUNTIME_URL;
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalEnvDashboardBundleDir === undefined) delete process.env[ENV_DASHBOARD_BUNDLE_DIR];
  else process.env[ENV_DASHBOARD_BUNDLE_DIR] = originalEnvDashboardBundleDir;
  if (originalEnvHttpPort === undefined) delete process.env.DATACORE_HTTP_PORT;
  else process.env.DATACORE_HTTP_PORT = originalEnvHttpPort;
  if (originalEnvRuntimeUrl === undefined) delete process.env.DATACORE_RUNTIME_URL;
  else process.env.DATACORE_RUNTIME_URL = originalEnvRuntimeUrl;
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) {
      try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
});

function mkBundleDir(): string {
  const d = mkdtempSync(join(tmpdir(), "dc-dashboard-"));
  tempDirs.push(d);
  mkdirSync(join(d, STATIC_DIR_NAME), { recursive: true });
  return d;
}

function makeConfig(overrides: Partial<DashboardConfig> = {}): DashboardConfig {
  const bundle = mkBundleDir();
  return {
    port: 5173,
    host: "127.0.0.1",
    staticDir: join(bundle, STATIC_DIR_NAME),
    statusScriptPath: join(bundle, STATUS_SCRIPT_RELATIVE),
    statusTimeoutMs: 100,
    bunPath: "/usr/bin/false",
    ...overrides,
  };
}

function makeSpawner(stub: SpawnedStatus): StatusSpawner {
  return async () => stub;
}

// -----------------------------------------------------------------------------
// resolveConfig
// -----------------------------------------------------------------------------

describe("resolveConfig", () => {
  test("requires DATACORE_LOCAL_BUNDLE_DIR", () => {
    expect(() => resolveConfig({})).toThrow(new RegExp(ENV_DASHBOARD_BUNDLE_DIR));
  });

  test("returns defaults when only bundle dir set", () => {
    const bundle = mkBundleDir();
    const config = resolveConfig({ [ENV_DASHBOARD_BUNDLE_DIR]: bundle });
    expect(config.port).toBe(DEFAULT_DASHBOARD_PORT);
    expect(config.host).toBe(DEFAULT_DASHBOARD_HOST);
    expect(config.statusTimeoutMs).toBe(DEFAULT_STATUS_TIMEOUT_MS);
    expect(config.staticDir).toBe(join(bundle, STATIC_DIR_NAME));
    expect(config.statusScriptPath).toBe(join(bundle, STATUS_SCRIPT_RELATIVE));
  });

  test("respects override env vars", () => {
    const bundle = mkBundleDir();
    const overrideStatic = mkBundleDir();
    const config = resolveConfig({
      [ENV_DASHBOARD_BUNDLE_DIR]: bundle,
      [ENV_DASHBOARD_PORT]: "9090",
      [ENV_DASHBOARD_HOST]: "localhost",
      [ENV_DASHBOARD_STATIC_DIR]: overrideStatic,
      [ENV_DASHBOARD_STATUS_TIMEOUT_MS]: "30000",
    });
    expect(config.port).toBe(9090);
    expect(config.host).toBe("localhost");
    expect(config.staticDir).toBe(overrideStatic);
    expect(config.statusTimeoutMs).toBe(30000);
  });

  test("rejects non-integer port", () => {
    const bundle = mkBundleDir();
    expect(() =>
      resolveConfig({
        [ENV_DASHBOARD_BUNDLE_DIR]: bundle,
        [ENV_DASHBOARD_PORT]: "not-a-port",
      }),
    ).toThrow(new RegExp(ENV_DASHBOARD_PORT));
  });

  test("rejects out-of-range port", () => {
    const bundle = mkBundleDir();
    expect(() =>
      resolveConfig({
        [ENV_DASHBOARD_BUNDLE_DIR]: bundle,
        [ENV_DASHBOARD_PORT]: "70000",
      }),
    ).toThrow();
  });

  test("rejects non-positive timeout", () => {
    const bundle = mkBundleDir();
    expect(() =>
      resolveConfig({
        [ENV_DASHBOARD_BUNDLE_DIR]: bundle,
        [ENV_DASHBOARD_STATUS_TIMEOUT_MS]: "0",
      }),
    ).toThrow();
  });
});

// -----------------------------------------------------------------------------
// resolveStaticPath
// -----------------------------------------------------------------------------

describe("resolveStaticPath", () => {
  test("maps / to /index.html", () => {
    const dir = "/srv/dashboard";
    expect(resolveStaticPath(dir, "/")).toBe("/srv/dashboard/index.html");
    expect(resolveStaticPath(dir, "")).toBe("/srv/dashboard/index.html");
  });

  test("resolves nested files inside static dir", () => {
    const dir = "/srv/dashboard";
    expect(resolveStaticPath(dir, "/assets/logo.svg")).toBe("/srv/dashboard/assets/logo.svg");
  });

  test("rejects parent traversal", () => {
    const dir = "/srv/dashboard";
    expect(resolveStaticPath(dir, "/../etc/passwd")).toBe(null);
    expect(resolveStaticPath(dir, "/assets/../../etc/passwd")).toBe(null);
  });

  test("rejects absolute path attempts", () => {
    const dir = "/srv/dashboard";
    expect(resolveStaticPath(dir, "//etc/passwd")).toBe("/srv/dashboard/etc/passwd");
    // Note: Node-style normalize collapses extra slashes — this is fine because
    // the result is still inside the static dir and stat() will return ENOENT.
  });

  test("rejects null bytes", () => {
    const dir = "/srv/dashboard";
    expect(resolveStaticPath(dir, "/foo\0bar")).toBe(null);
  });

  test("strips query and fragment", () => {
    const dir = "/srv/dashboard";
    expect(resolveStaticPath(dir, "/app.js?v=1")).toBe("/srv/dashboard/app.js");
    expect(resolveStaticPath(dir, "/app.js#hash")).toBe("/srv/dashboard/app.js");
  });

  test("rejects malformed URI encoding", () => {
    const dir = "/srv/dashboard";
    expect(resolveStaticPath(dir, "/%E0%A4%A")).toBe(null);
  });
});

// -----------------------------------------------------------------------------
// mimeForPath
// -----------------------------------------------------------------------------

describe("mimeForPath", () => {
  test("html/css/js/svg are correctly identified", () => {
    expect(mimeForPath("/foo/index.html")).toBe("text/html; charset=utf-8");
    expect(mimeForPath("/foo/styles.css")).toBe("text/css; charset=utf-8");
    expect(mimeForPath("/foo/app.js")).toBe("application/javascript; charset=utf-8");
    expect(mimeForPath("/foo/logo.svg")).toBe("image/svg+xml");
  });
  test("unknown extensions fall back", () => {
    expect(mimeForPath("/foo/bar.unknownext")).toBe("application/octet-stream");
    expect(mimeForPath("/foo/no-extension")).toBe("application/octet-stream");
  });
  test("upper-case extensions still match", () => {
    expect(mimeForPath("/foo/STYLES.CSS")).toBe("text/css; charset=utf-8");
  });
});

// -----------------------------------------------------------------------------
// parseRequest
// -----------------------------------------------------------------------------

describe("parseRequest", () => {
  test("extracts path, method, and project query", () => {
    const r = parseRequest(new Request("http://localhost:5173/api/status?project=datacore-platform", { method: "GET" }));
    expect(r.method).toBe("GET");
    expect(r.path).toBe("/api/status");
    expect(r.project).toBe("datacore-platform");
  });
  test("treats blank project as null", () => {
    const r = parseRequest(new Request("http://localhost:5173/api/status?project=", { method: "GET" }));
    expect(r.project).toBe(null);
  });
  test("treats absent project as null", () => {
    const r = parseRequest(new Request("http://localhost:5173/api/status", { method: "GET" }));
    expect(r.project).toBe(null);
  });
});

// -----------------------------------------------------------------------------
// invokeStatus
// -----------------------------------------------------------------------------

describe("invokeStatus", () => {
  const baseOptions = {
    bunPath: "bun",
    statusScriptPath: "/tmp/datacore-status.ts",
    project: "datacore-platform" as string | null,
    env: {} as NodeJS.ProcessEnv,
    timeoutMs: 1000,
  };

  test("returns parsed status on exit 0", async () => {
    const stub: SpawnedStatus = {
      exitCode: STATUS_EXIT_CODE_OK,
      stdout: '{"project":"datacore-platform","workers":{"registeredCount":0}}',
      stderr: "",
      timedOut: false,
    };
    const result = await invokeStatus(baseOptions, makeSpawner(stub));
    expect(result.ok).toBe(true);
    expect(result.statusCode).toBe(HTTP_OK);
    const body = result.body as { status: { project: string; workers: { registeredCount: number } }; exitCode: number };
    expect(body.status.project).toBe("datacore-platform");
    expect(body.exitCode).toBe(STATUS_EXIT_CODE_OK);
  });

  test("treats exit 1 (has unresolvable blocker) as a successful render", async () => {
    const stub: SpawnedStatus = {
      exitCode: STATUS_EXIT_CODE_HAS_UNRESOLVABLE_BLOCKER,
      stdout: '{"project":"datacore-platform","tasks":{"tasks":[]}}',
      stderr: "",
      timedOut: false,
    };
    const result = await invokeStatus(baseOptions, makeSpawner(stub));
    expect(result.ok).toBe(true);
    expect(result.statusCode).toBe(HTTP_OK);
    const body = result.body as { exitCode: number };
    expect(body.exitCode).toBe(STATUS_EXIT_CODE_HAS_UNRESOLVABLE_BLOCKER);
  });

  test("maps usage error (exit 2) to HTTP 400", async () => {
    const stub: SpawnedStatus = {
      exitCode: STATUS_EXIT_CODE_USAGE_ERROR,
      stdout: "",
      stderr: "DATACORE_HTTP_PORT is not set",
      timedOut: false,
    };
    const result = await invokeStatus(baseOptions, makeSpawner(stub));
    expect(result.ok).toBe(false);
    expect(result.statusCode).toBe(HTTP_BAD_REQUEST);
    expect(JSON.stringify(result.body)).toContain("DATACORE_HTTP_PORT");
  });

  test("maps runtime unreachable (exit 3) to HTTP 504", async () => {
    const stub: SpawnedStatus = {
      exitCode: STATUS_EXIT_CODE_RUNTIME_UNREACHABLE,
      stdout: "",
      stderr: "ECONNREFUSED",
      timedOut: false,
    };
    const result = await invokeStatus(baseOptions, makeSpawner(stub));
    expect(result.ok).toBe(false);
    expect(result.statusCode).toBe(HTTP_GATEWAY_TIMEOUT);
    expect(JSON.stringify(result.body)).toContain("ECONNREFUSED");
  });

  test("maps timeout to HTTP 504", async () => {
    const stub: SpawnedStatus = { exitCode: -1, stdout: "", stderr: "", timedOut: true };
    const result = await invokeStatus(baseOptions, makeSpawner(stub));
    expect(result.statusCode).toBe(HTTP_GATEWAY_TIMEOUT);
    expect(JSON.stringify(result.body)).toContain("timed out");
  });

  test("maps spawn error to HTTP 500", async () => {
    const stub: SpawnedStatus = { exitCode: -1, stdout: "", stderr: "", timedOut: false, spawnError: "ENOENT" };
    const result = await invokeStatus(baseOptions, makeSpawner(stub));
    expect(result.statusCode).toBe(HTTP_INTERNAL);
    expect(JSON.stringify(result.body)).toContain("ENOENT");
  });

  test("maps non-JSON stdout to HTTP 500", async () => {
    const stub: SpawnedStatus = {
      exitCode: STATUS_EXIT_CODE_OK,
      stdout: "this is not json",
      stderr: "",
      timedOut: false,
    };
    const result = await invokeStatus(baseOptions, makeSpawner(stub));
    expect(result.statusCode).toBe(HTTP_INTERNAL);
    expect(JSON.stringify(result.body)).toContain("non-JSON");
  });

  test("maps unexpected exit code to HTTP 500", async () => {
    const stub: SpawnedStatus = { exitCode: 42, stdout: "", stderr: "weird", timedOut: false };
    const result = await invokeStatus(baseOptions, makeSpawner(stub));
    expect(result.statusCode).toBe(HTTP_INTERNAL);
    expect(JSON.stringify(result.body)).toContain("42");
  });
});

// -----------------------------------------------------------------------------
// handleRequest
// -----------------------------------------------------------------------------

describe("handleRequest", () => {
  test("405 on POST", async () => {
    const config = makeConfig();
    const res = await handleRequest(new Request("http://localhost:5173/", { method: "POST" }), config);
    expect(res.status).toBe(HTTP_METHOD_NOT_ALLOWED);
  });

  test("serves static file when present", async () => {
    const config = makeConfig();
    writeFileSync(join(config.staticDir, "index.html"), "<!doctype html><title>ok</title>");
    const res = await handleRequest(new Request("http://localhost:5173/"), config);
    expect(res.status).toBe(HTTP_OK);
    expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    const body = await res.text();
    expect(body).toContain("doctype");
  });

  test("404 when static file missing", async () => {
    const config = makeConfig();
    const res = await handleRequest(new Request("http://localhost:5173/missing.html"), config);
    expect(res.status).toBe(HTTP_NOT_FOUND);
  });

  test("/api/status returns the spawner's parsed report", async () => {
    const config = makeConfig();
    const spawner = makeSpawner({
      exitCode: STATUS_EXIT_CODE_OK,
      stdout: '{"project":"datacore-platform","workers":{"registeredCount":2}}',
      stderr: "",
      timedOut: false,
    });
    const res = await handleRequest(new Request("http://localhost:5173/api/status?project=datacore-platform"), config, spawner);
    expect(res.status).toBe(HTTP_OK);
    const body = await res.json() as { status: { workers: { registeredCount: number } } };
    expect(body.status.workers.registeredCount).toBe(2);
  });

  test("/api/status surfaces runtime unreachable as 504 JSON", async () => {
    const config = makeConfig();
    const spawner = makeSpawner({
      exitCode: STATUS_EXIT_CODE_RUNTIME_UNREACHABLE,
      stdout: "",
      stderr: "MCP HTTP 503",
      timedOut: false,
    });
    const res = await handleRequest(new Request("http://localhost:5173/api/status"), config, spawner);
    expect(res.status).toBe(HTTP_GATEWAY_TIMEOUT);
    const body = await res.json() as { error: string };
    expect(body.error).toContain("503");
  });

  test("/api/status content-type is JSON", async () => {
    const config = makeConfig();
    const spawner = makeSpawner({
      exitCode: STATUS_EXIT_CODE_OK,
      stdout: '{"project":"datacore-platform"}',
      stderr: "",
      timedOut: false,
    });
    const res = await handleRequest(new Request("http://localhost:5173/api/status"), config, spawner);
    expect(res.headers.get("Content-Type")).toContain("application/json");
  });

  test("/api/graph returns JSON payload when bundle env is missing graph tokens", async () => {
    const bundle = mkBundleDir();
    mkdirSync(join(bundle, "generated"), { recursive: true });
    process.env[ENV_DASHBOARD_BUNDLE_DIR] = bundle;
    process.env.DATACORE_RUNTIME_URL = "http://127.0.0.1:43123";
    const previousDesktopToken = process.env.CLAUDE_DESKTOP_TOKEN;
    const previousCodeToken = process.env.CLAUDE_CODE_TOKEN;
    delete process.env.CLAUDE_DESKTOP_TOKEN;
    delete process.env.CLAUDE_CODE_TOKEN;

    try {
      const config = makeConfig();
      const res = await handleRequest(new Request(`http://localhost:5173${ROUTE_API_GRAPH}`), config);
      expect(res.status).toBe(HTTP_INTERNAL);
      const body = await res.json() as { error: string };
      expect(body.error).toMatch(/Missing Local Edition client token|HTTP 401/u);
    } finally {
      if (previousDesktopToken === undefined) delete process.env.CLAUDE_DESKTOP_TOKEN;
      else process.env.CLAUDE_DESKTOP_TOKEN = previousDesktopToken;
      if (previousCodeToken === undefined) delete process.env.CLAUDE_CODE_TOKEN;
      else process.env.CLAUDE_CODE_TOKEN = previousCodeToken;
    }
  });

  test("/api/graph/stream proxies Runtime graph SSE with dashboard auth", async () => {
    const config = makeConfig();
    const bundle = mkBundleDir();
    const generated = join(bundle, "generated");
    mkdirSync(generated, { recursive: true });
    writeFileSync(join(generated, "client-tokens.env"), "CLAUDE_DESKTOP_TOKEN=test-token\n", "utf8");

    process.env[ENV_DASHBOARD_BUNDLE_DIR] = bundle;
    process.env.DATACORE_HTTP_PORT = "43123";

    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(": connected\n\nevent: graph_batch\ndata: {\"events\":[]}\n\n"));
          controller.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8" },
      });
    }) as typeof fetch;

    try {
      const res = await handleRequest(
        new Request(`http://localhost:5173${ROUTE_API_GRAPH_STREAM}?project=datacore-platform&limit=25&offset=2&source=extractor:markdown-docs`),
        config,
      );
      expect(res.status).toBe(HTTP_OK);
      expect(res.headers.get("Content-Type")).toContain("text/event-stream");
      expect(await res.text()).toContain("event: graph_batch");
      expect(calls).toEqual([
        "http://127.0.0.1:43123/api/v1/graph/stream?project=datacore-platform&limit=25&offset=2&source=extractor:markdown-docs",
      ]);
    } finally {
      globalThis.fetch = originalFetch;
      delete process.env[ENV_DASHBOARD_BUNDLE_DIR];
      delete process.env.DATACORE_HTTP_PORT;
    }
  });

  test("/api/graph accepts replay and neighborhood query controls", async () => {
    const config = makeConfig();
    const bundle = mkBundleDir();
    const generated = join(bundle, "generated");
    mkdirSync(generated, { recursive: true });
    writeFileSync(join(generated, "client-tokens.env"), "CLAUDE_DESKTOP_TOKEN=test-token\n", "utf8");

    process.env[ENV_DASHBOARD_BUNDLE_DIR] = bundle;
    process.env.DATACORE_HTTP_PORT = "43123";

    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);

      if (url.includes("/api/v1/graph/snapshot")) {
        return Response.json({ counts: {}, front_door_action: "get_project_graph_snapshot" });
      }
      if (url.includes("/api/v1/graph/history")) {
        return Response.json({
          events: [],
          front_door_action: "get_project_graph_history",
          has_more: false,
          history_limit: 50,
          next_offset: null,
          possibly_truncated: false,
          replay_offset: 0,
        });
      }
      if (url.includes("/api/v1/graph/gaps")) {
        return Response.json({
          counts: { unbridged_doc_nodes: 0, unbridged_code_nodes: 0 },
          front_door_action: "get_project_graph_gaps",
          unbridged_doc_nodes: [],
          unbridged_code_nodes: [],
        });
      }
      if (url.includes("/api/v1/graph/neighborhood")) {
        return Response.json({ center: null, front_door_action: "get_project_graph_neighborhood", node_id: "code:file:src/features/graphs/service.ts" });
      }
      throw new Error(`Unexpected graph HTTP url: ${url}`);
    }) as typeof fetch;

    try {
      const res = await handleRequest(
        new Request("http://localhost:5173/api/graph?project=datacore-platform&history_limit=50&neighborhood_limit=24&node_id=code:file:src/features/graphs/service.ts"),
        config,
      );
      expect(res.status).toBe(HTTP_OK);
      const body = await res.json() as { graph: { metrics: { history_event_count: number } } };
      expect(body.graph.metrics.history_event_count).toBe(0);
      expect(calls).toEqual([
        "http://127.0.0.1:43123/api/v1/graph/snapshot?project=datacore-platform",
        "http://127.0.0.1:43123/api/v1/graph/history?project=datacore-platform&limit=50&offset=0",
        "http://127.0.0.1:43123/api/v1/graph/gaps?project=datacore-platform&limit=10",
        "http://127.0.0.1:43123/api/v1/graph/neighborhood?project=datacore-platform&limit=24&node_id=code%3Afile%3Asrc%2Ffeatures%2Fgraphs%2Fservice.ts",
      ]);
    } finally {
      globalThis.fetch = originalFetch;
      delete process.env[ENV_DASHBOARD_BUNDLE_DIR];
      delete process.env.DATACORE_HTTP_PORT;
    }
  });
});
