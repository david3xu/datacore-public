import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { statusLocalEdition } from "./status-datacore-local";
import type { CommandRunner } from "./local-process";

function writeExecutable(path: string, content: string): void {
  writeFileSync(path, content, "utf8");
  chmodSync(path, 0o755);
}

function createBundle(options: {
  readonly runtimeReady: boolean;
  readonly coordinatorReady: boolean;
  readonly gatewayReady: boolean;
  readonly launcherProbeReady: boolean;
}): {
  readonly bundleDir: string;
  readonly runner: CommandRunner;
  readonly calls: string[];
} {
  const bundleDir = mkdtempSync(join(tmpdir(), "datacore-status-local-"));
  const supportDir = join(bundleDir, "support");
  mkdirSync(supportDir, { recursive: true });

  writeFileSync(
    join(bundleDir, ".env"),
    [
      "DATACORE_HTTP_PORT=53121",
      "COORDINATOR_HTTP_PORT=53122",
      "GATEWAY_HTTP_PORT=53123",
      "",
    ].join("\n"),
    "utf8",
  );

  writeExecutable(join(supportDir, "claude-desktop-datacore-mcp.sh"), "#!/bin/sh\nexit 0\n");

  const calls: string[] = [];
  const readinessByPort: Record<string, boolean> = {
    "53121": options.runtimeReady,
    "53122": options.coordinatorReady,
    "53123": options.gatewayReady,
  };
  const runner: CommandRunner = (command, args) => {
    calls.push([command, ...args].join(" "));
    if (command === "sh" || (command === "docker" && args.join(" ") === "compose version")) return { status: 0 };
    if (command === "curl") {
      const url = args[args.length - 1] ?? "";
      const port = /:(\d+)\/ready$/.exec(url)?.[1] ?? "";
      return { status: readinessByPort[port] ? 0 : 22 };
    }
    if (command === "bun") return { status: options.launcherProbeReady ? 0 : 1 };
    return { status: 0 };
  };

  return { bundleDir, runner, calls };
}

describe("status-datacore-local.sh", () => {
  test("passes only after compose, service readiness, and MCP launcher checks pass", () => {
    const fixture = createBundle({
      runtimeReady: true,
      coordinatorReady: true,
      gatewayReady: true,
      launcherProbeReady: true,
    });
    try {
      statusLocalEdition(fixture.bundleDir, fixture.runner);
      expect(fixture.calls).toContain("docker compose -p datacore-local -f docker-compose.yml ps");
      expect(fixture.calls).toContain("curl -fsS --connect-timeout 2 --max-time 5 http://127.0.0.1:53121/ready");
      expect(fixture.calls).toContain(`bun ${join(fixture.bundleDir, "support/mcp-launcher-probe.js")} --launcher ${join(fixture.bundleDir, "support/claude-desktop-datacore-mcp.sh")} --required auto-workflow`);
    } finally {
      rmSync(fixture.bundleDir, { force: true, recursive: true });
    }
  });

  test("exits nonzero when any service readiness check fails", () => {
    const fixture = createBundle({
      runtimeReady: true,
      coordinatorReady: false,
      gatewayReady: true,
      launcherProbeReady: true,
    });
    try {
      expect(() => statusLocalEdition(fixture.bundleDir, fixture.runner)).toThrow("status checks failed");
      expect(fixture.calls).toContain("docker compose -p datacore-local -f docker-compose.yml ps");
      expect(fixture.calls).toContain("curl -fsS --connect-timeout 2 --max-time 5 http://127.0.0.1:53121/ready");
      expect(fixture.calls).toContain("curl -fsS --connect-timeout 2 --max-time 5 http://127.0.0.1:53122/ready");
      expect(fixture.calls).toContain("curl -fsS --connect-timeout 2 --max-time 5 http://127.0.0.1:53123/ready");
    } finally {
      rmSync(fixture.bundleDir, { force: true, recursive: true });
    }
  });

  test("exits nonzero when the MCP launcher probe fails", () => {
    const fixture = createBundle({
      runtimeReady: true,
      coordinatorReady: true,
      gatewayReady: true,
      launcherProbeReady: false,
    });
    try {
      expect(() => statusLocalEdition(fixture.bundleDir, fixture.runner)).toThrow("status checks failed");
      expect(fixture.calls.some((call) => call.includes("--required auto-workflow"))).toBe(true);
    } finally {
      rmSync(fixture.bundleDir, { force: true, recursive: true });
    }
  });

  test("exits nonzero when the MCP launcher is missing", () => {
    const fixture = createBundle({
      runtimeReady: true,
      coordinatorReady: true,
      gatewayReady: true,
      launcherProbeReady: true,
    });
    try {
      rmSync(join(fixture.bundleDir, "support", "claude-desktop-datacore-mcp.sh"));
      expect(existsSync(join(fixture.bundleDir, "support", "claude-desktop-datacore-mcp.sh"))).toBe(false);
      expect(() => statusLocalEdition(fixture.bundleDir, fixture.runner)).toThrow("status checks failed");
      expect(fixture.calls.some((call) => call.includes("mcp-launcher-probe.js"))).toBe(false);
    } finally {
      rmSync(fixture.bundleDir, { force: true, recursive: true });
    }
  });
});
