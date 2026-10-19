import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractStringField } from "../../src/json.ts";
import { createProofSummary } from "../../src/local-entry/proof-summary";
import {
  defaultBasicLocalEntryArtifactDir,
  defaultGeneratedClaudeDesktopConfigPath,
  defaultProofSummaryPath,
  defaultStatusSummaryPath,
} from "../../src/local-entry/constants";
import { parseBasicLocalEntryProofArgs, runBasicLocalEntryProof } from "../../src/local-entry/proof-run";
import { loadRootEnvValues } from "../../src/local-entry/root-env";
import { resolveBasicLocalEntryEndpoints } from "../../src/local-entry/runtime-endpoints";
import { proofSummaryRunOptionsFromArgs, statusRunProbeOptionsFromArgs, statusRunUsage } from "../../src/local-entry/status-main";
import { createStatusSummary } from "../../src/local-entry/status-summary";
import type { StatusActiveWorkspacesSummary } from "../../src/local-entry/status-types";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-basic-local-entry-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveUrlsFromEnv(envContent: string): { runtimeMcp: string; runtimeReady: string; coordinatorReady: string; gatewayReady: string } {
  const root = tempDir();
  const envPath = join(root, ".env");
  writeFileSync(envPath, envContent, "utf8");
  try {
    const env = { ...process.env };
    delete env.DATACORE_RUNTIME_URL;
    delete env.DATACORE_HTTP_BASE_URL;
    delete env.DATACORE_COORDINATOR_URL;
    delete env.DATACORE_GATEWAY_URL;
    const endpoints = resolveBasicLocalEntryEndpoints(loadRootEnvValues(root, env));
    return {
      runtimeMcp: endpoints.runtimeMcpUrl,
      runtimeReady: endpoints.runtimeReadyUrl,
      coordinatorReady: endpoints.coordinatorReadyUrl,
      gatewayReady: endpoints.gatewayReadyUrl,
    };
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

function activeWorkspacesSummary(overrides: Partial<StatusActiveWorkspacesSummary> = {}): StatusActiveWorkspacesSummary {
  return {
    status: "ok",
    workspaces_root: "/tmp/workspaces",
    diagnostic: "Found 1 runtime container(s) with published host ports.",
    unreadable_workspaces: [],
    candidates: [
      {
        container_name: "datacore-runtime-1",
        compose_project: "datacore-platform",
        host_port: "53123",
        workspace: "datacore-platform",
        candidate_status: "matched",
        runtime_mcp_url: "http://127.0.0.1:53123/mcp",
        coordinator_ready_url: "http://127.0.0.1:54110/ready",
        coordinator_ready: true,
        current_source_status: "current-source",
        image_identity: {
          status: "pass",
          actual: "datacore:0.1.5",
          expected: "datacore:0.1.5",
        },
        mcp_surface: {
          status: "pass",
          check_status: "ok",
          available_tool_count: 50,
          required_tool_count: 50,
          missing_tools: [],
        },
        runtime_version: {
          status: "pass",
          actual: "0.1.5",
          expected: "0.1.5",
        },
      },
    ],
    ...overrides,
  };
}

describe("basic local-entry helpers", () => {
  test("extracts string fields from JSON payloads", () => {
    expect(extractStringField({ token: "abc" }, "token")).toBe("abc");
    expect(() => extractStringField({ token: 123 }, "token")).toThrow("Missing string field");
  });

  test("resolves basic local-entry URLs from explicit service endpoints", () => {
    expect(resolveUrlsFromEnv([
      "DATACORE_RUNTIME_URL=https://runtime.example.com/datacore/",
      "DATACORE_COORDINATOR_URL=https://coordinator.example.com/control/",
      "DATACORE_GATEWAY_URL=https://gateway.example.com/edge/",
      "",
    ].join("\n"))).toEqual({
      runtimeMcp: "https://runtime.example.com/datacore/mcp",
      runtimeReady: "https://runtime.example.com/datacore/ready",
      coordinatorReady: "https://coordinator.example.com/control/ready",
      gatewayReady: "https://gateway.example.com/edge/ready",
    });
  });

  test("keeps local port fallback when explicit service endpoints are absent", () => {
    expect(resolveUrlsFromEnv([
      "DATACORE_HTTP_PORT=53123",
      "COORDINATOR_HTTP_PORT=54110",
      "GATEWAY_HTTP_PORT=54210",
      "",
    ].join("\n"))).toEqual({
      runtimeMcp: "http://127.0.0.1:53123/mcp",
      runtimeReady: "http://127.0.0.1:53123/ready",
      coordinatorReady: "http://127.0.0.1:54110/ready",
      gatewayReady: "http://127.0.0.1:54210/ready",
    });
  });

  test("builds status run probe options with shell-compatible defaults", () => {
    const root = tempDir();
    try {
      writeFileSync(join(root, ".env"), [
        "DATACORE_HTTP_PORT=53123",
        "COORDINATOR_HTTP_PORT=54110",
        "GATEWAY_HTTP_PORT=54210",
        "",
      ].join("\n"), "utf8");

      const options = statusRunProbeOptionsFromArgs([], { HOME: "/tmp/home", DATACORE_PLATFORM_ROOT: root }, "/ignored");
      const artifactDir = defaultBasicLocalEntryArtifactDir(root);

      expect(options.rootDir).toBe(root);
      expect(options.artifactDir).toBe(artifactDir);
      expect(options.outputPath).toBe(defaultStatusSummaryPath(artifactDir));
      expect(options.checkLiveConfig).toBe(false);
      expect(options.env?.DATACORE_HTTP_PORT).toBe("53123");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("parses status run overrides and rejects unsupported options", () => {
    const root = tempDir();
    try {
      writeFileSync(join(root, ".env"), ["DATACORE_HTTP_PORT=53123", "COORDINATOR_HTTP_PORT=54110", "GATEWAY_HTTP_PORT=54210", ""].join("\n"), "utf8");
      const outputDir = join(root, "artifacts");
      const output = join(root, "custom-status.json");

      const options = statusRunProbeOptionsFromArgs(
        ["--root-dir", root, "--output-dir", outputDir, "--output", output, "--check-live-config"],
        { HOME: "/tmp/home" },
      );

      expect(options.artifactDir).toBe(outputDir);
      expect(options.outputPath).toBe(output);
      expect(options.checkLiveConfig).toBe(true);
      expect(() => statusRunProbeOptionsFromArgs(["--root-dir", root, "--unknown"], { HOME: "/tmp/home" })).toThrow("Unknown option");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("renders status run help for the stable shell command", () => {
    expect(statusRunUsage()).toContain("bash scripts/basic-local-entry/status.sh [options]");
    expect(statusRunUsage()).toContain("--check-live-config");
  });

  test("builds proof summary options from root env and shell-compatible defaults", () => {
    const root = tempDir();
    try {
      writeFileSync(join(root, ".env"), ["DATACORE_RUNTIME_URL=https://runtime.example.com/base/", "DATACORE_COORDINATOR_URL=https://coordinator.example.com/", "DATACORE_GATEWAY_URL=https://gateway.example.com/", ""].join("\n"), "utf8");
      const artifactDir = defaultBasicLocalEntryArtifactDir(root);

      expect(proofSummaryRunOptionsFromArgs([], { HOME: "/tmp/home", DATACORE_PLATFORM_ROOT: root }, "/ignored")).toEqual({
        outputPath: defaultProofSummaryPath(artifactDir),
        runtimeUrl: "https://runtime.example.com/base/mcp",
        claudeDesktopConfigPath: defaultGeneratedClaudeDesktopConfigPath(artifactDir),
      });
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("builds proof runner options with shell-compatible defaults", () => {
    const root = tempDir();
    try {
      const artifactDir = join(root, "proof-artifacts");

      expect(parseBasicLocalEntryProofArgs([], { DATACORE_PLATFORM_ROOT: root }, "/ignored")).toEqual({
        rootDir: root,
        artifactDir: defaultBasicLocalEntryArtifactDir(root),
        skipBootstrap: false,
      });
      expect(parseBasicLocalEntryProofArgs(["--output-dir", artifactDir, "--skip-bootstrap"], {}, root)).toEqual({
        rootDir: root,
        artifactDir,
        skipBootstrap: true,
      });
      expect(parseBasicLocalEntryProofArgs(["--help"], {}, root)).toBeNull();
      expect(() => parseBasicLocalEntryProofArgs(["--unknown"], {}, root)).toThrow("Unknown option");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("runs proof steps directly through package and proof owners", async () => {
    const root = tempDir();
    const artifactDir = join(root, "artifacts");
    const calls: string[] = [];

    const exit = await runBasicLocalEntryProof(
      { rootDir: root, artifactDir, skipBootstrap: true },
      {
        setup: (argv, env) => {
          calls.push(`setup:${argv.join(" ")}:${env.DATACORE_PLATFORM_ROOT}`);
          return 0;
        },
        verifyClaudeDesktopConfig: (argv) => {
          calls.push(`verify:${argv.join(" ")}`);
          return 0;
        },
        runFrontDoorProof: (proofRoot) => {
          calls.push(`front-door:${proofRoot}`);
          return 0;
        },
        writeProofSummary: (argv) => {
          calls.push(`summary:${argv.join(" ")}`);
          return 0;
        },
      },
    );

    expect(exit).toBe(0);
    expect(calls).toEqual([
      `setup:run --output-dir ${artifactDir} --skip-bootstrap:${root}`,
      `verify:verify --output-dir ${artifactDir}`,
      `front-door:${root}`,
      `summary:proof-summary-run --root-dir ${root} --output-dir ${artifactDir}`,
    ]);
    rmSync(root, { force: true, recursive: true });
  });

  test("parses proof summary output overrides and rejects unsupported options", () => {
    const root = tempDir();
    try {
      writeFileSync(
        join(root, ".env"),
        [
          "DATACORE_HTTP_PORT=53123",
          "COORDINATOR_HTTP_PORT=54110",
          "GATEWAY_HTTP_PORT=5210",
          "",
        ].join("\n"),
        "utf8",
      );
      const outputDir = join(root, "artifacts");
      const output = join(root, "proof.json");

      expect(proofSummaryRunOptionsFromArgs(["--root-dir", root, "--output-dir", outputDir, "--output", output], { HOME: "/tmp/home" })).toEqual({
        outputPath: output,
        runtimeUrl: "http://127.0.0.1:53123/mcp",
        claudeDesktopConfigPath: defaultGeneratedClaudeDesktopConfigPath(outputDir),
      });
      expect(() => proofSummaryRunOptionsFromArgs(["--root-dir", root, "--unknown"], { HOME: "/tmp/home" })).toThrow("Unknown option");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("creates ok status summary when required artifacts are healthy", () => {
    const root = tempDir();
    try {
      const tokenEnv = join(root, "client-tokens.env");
      const generatedConfig = join(root, "claude_desktop_config.json");
      writeFileSync(tokenEnv, "CLAUDE_DESKTOP_TOKEN=x\n", "utf8");
      writeFileSync(generatedConfig, "{}\n", "utf8");

      const summary = createStatusSummary({
        outputPath: join(root, "status.json"),
        runtimeMcpUrl: "http://127.0.0.1:43123/mcp",
        runtimeReadyUrl: "http://127.0.0.1:43123/ready",
        runtimeReady: true,
        coordinatorReadyUrl: "http://127.0.0.1:44110/ready",
        coordinatorReady: true,
        gatewayReadyUrl: "http://127.0.0.1:4210/ready",
        gatewayReady: true,
        tokenEnv,
        generatedConfig,
        generatedVerifyExit: 0,
        generatedVerifyLog: join(root, "generated.log"),
        liveConfig: join(root, "live.json"),
        liveConfigExists: false,
        checkLiveConfig: false,
        liveVerifyExit: 1,
        liveVerifyLog: join(root, "live.log"),
        activeWorkspaces: activeWorkspacesSummary(),
      });

      expect(summary.status).toBe("ok");
      expect(summary.tokens).toEqual({ path: tokenEnv, exists: true });
      expect(summary.active_workspaces).toEqual(activeWorkspacesSummary());
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("blocks status summary when active workspace current-source signals drift", () => {
    const summary = createStatusSummary({
      outputPath: "/tmp/status.json",
      runtimeMcpUrl: "mcp",
      runtimeReadyUrl: "ready",
      runtimeReady: true,
      coordinatorReadyUrl: "coordinator",
      coordinatorReady: true,
      gatewayReadyUrl: "gateway",
      gatewayReady: true,
      tokenEnv: "/tmp/missing-token.env",
      generatedConfig: "/tmp/missing-config.json",
      generatedVerifyExit: 0,
      generatedVerifyLog: "/tmp/generated.log",
      liveConfig: "/tmp/live.json",
      liveConfigExists: false,
      checkLiveConfig: false,
      liveVerifyExit: 1,
      liveVerifyLog: "/tmp/live.log",
      activeWorkspaces: activeWorkspacesSummary({
        candidates: [
          {
            ...activeWorkspacesSummary().candidates[0],
            current_source_status: "drifted",
            mcp_surface: {
              status: "fail",
              check_status: "missing-tools",
              available_tool_count: 49,
              required_tool_count: 50,
              missing_tools: ["wake_worker"],
              diagnostic: "missing wake_worker",
            },
          },
        ],
      }),
    });

    expect(summary.status).toBe("blocked");
    expect(summary.active_workspaces).toEqual(activeWorkspacesSummary({
      candidates: [
        {
          ...activeWorkspacesSummary().candidates[0],
          current_source_status: "drifted",
          mcp_surface: {
            status: "fail",
            check_status: "missing-tools",
            available_tool_count: 49,
            required_tool_count: 50,
            missing_tools: ["wake_worker"],
            diagnostic: "missing wake_worker",
          },
        },
      ],
    }));
  });

  test("blocks status summary when active workspace discovery cannot inspect docker", () => {
    const summary = createStatusSummary({
      outputPath: "/tmp/status.json",
      runtimeMcpUrl: "mcp",
      runtimeReadyUrl: "ready",
      runtimeReady: true,
      coordinatorReadyUrl: "coordinator",
      coordinatorReady: true,
      gatewayReadyUrl: "gateway",
      gatewayReady: true,
      tokenEnv: "/tmp/missing-token.env",
      generatedConfig: "/tmp/missing-config.json",
      generatedVerifyExit: 0,
      generatedVerifyLog: "/tmp/generated.log",
      liveConfig: "/tmp/live.json",
      liveConfigExists: false,
      checkLiveConfig: false,
      liveVerifyExit: 1,
      liveVerifyLog: "/tmp/live.log",
      activeWorkspaces: activeWorkspacesSummary({
        status: "no-docker",
        diagnostic: "Docker daemon is not reachable.",
        candidates: [],
      }),
    });

    expect(summary.status).toBe("blocked");
  });

  test("blocks status summary when coordinator readiness fails", () => {
    const root = tempDir();
    try {
      const tokenEnv = join(root, "client-tokens.env");
      const generatedConfig = join(root, "claude_desktop_config.json");
      writeFileSync(tokenEnv, "CLAUDE_DESKTOP_TOKEN=x\n", "utf8");
      writeFileSync(generatedConfig, "{}\n", "utf8");

      const summary = createStatusSummary({
        outputPath: join(root, "status.json"),
        runtimeMcpUrl: "http://127.0.0.1:43123/mcp",
        runtimeReadyUrl: "http://127.0.0.1:43123/ready",
        runtimeReady: true,
        coordinatorReadyUrl: "http://127.0.0.1:44110/ready",
        coordinatorReady: false,
        gatewayReadyUrl: "http://127.0.0.1:4210/ready",
        gatewayReady: true,
        tokenEnv,
        generatedConfig,
        generatedVerifyExit: 0,
        generatedVerifyLog: join(root, "generated.log"),
        liveConfig: join(root, "live.json"),
        liveConfigExists: false,
        checkLiveConfig: false,
        liveVerifyExit: 1,
        liveVerifyLog: join(root, "live.log"),
      });

      expect(summary.status).toBe("blocked");
      expect(summary.coordinator).toEqual({ ready_url: "http://127.0.0.1:44110/ready", ready: false });
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("blocks status summary when gateway readiness fails", () => {
    const root = tempDir();
    try {
      const tokenEnv = join(root, "client-tokens.env");
      const generatedConfig = join(root, "claude_desktop_config.json");
      writeFileSync(tokenEnv, "CLAUDE_DESKTOP_TOKEN=x\n", "utf8");
      writeFileSync(generatedConfig, "{}\n", "utf8");

      const summary = createStatusSummary({
        outputPath: join(root, "status.json"),
        runtimeMcpUrl: "http://127.0.0.1:43123/mcp",
        runtimeReadyUrl: "http://127.0.0.1:43123/ready",
        runtimeReady: true,
        coordinatorReadyUrl: "http://127.0.0.1:44110/ready",
        coordinatorReady: true,
        gatewayReadyUrl: "http://127.0.0.1:4210/ready",
        gatewayReady: false,
        tokenEnv,
        generatedConfig,
        generatedVerifyExit: 0,
        generatedVerifyLog: join(root, "generated.log"),
        liveConfig: join(root, "live.json"),
        liveConfigExists: false,
        checkLiveConfig: false,
        liveVerifyExit: 1,
        liveVerifyLog: join(root, "live.log"),
      });

      expect(summary.status).toBe("blocked");
      expect(summary.gateway).toEqual({ ready_url: "http://127.0.0.1:4210/ready", ready: false });
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("blocks status summary when generated config verification fails", () => {
    const summary = createStatusSummary({
      outputPath: "/tmp/status.json",
      runtimeMcpUrl: "mcp",
      runtimeReadyUrl: "ready",
      runtimeReady: true,
      coordinatorReadyUrl: "coordinator",
      coordinatorReady: false,
      gatewayReadyUrl: "gateway",
      gatewayReady: false,
      tokenEnv: "/tmp/missing-token.env",
      generatedConfig: "/tmp/missing-config.json",
      generatedVerifyExit: 1,
      generatedVerifyLog: "/tmp/generated.log",
      liveConfig: "/tmp/live.json",
      liveConfigExists: false,
      checkLiveConfig: false,
      liveVerifyExit: 1,
      liveVerifyLog: "/tmp/live.log",
    });

    expect(summary.status).toBe("blocked");
  });

  test("creates proof summary", () => {
    expect(createProofSummary({ outputPath: "/tmp/proof.json", runtimeUrl: "http://runtime/mcp", claudeDesktopConfigPath: "/tmp/config.json" })).toEqual({
      status: "ok",
      runtime_url: "http://runtime/mcp",
      claude_desktop_config_path: "/tmp/config.json",
      front_door_proof: "passed",
    });
  });
});
