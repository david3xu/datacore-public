import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, describe, expect, test } from "bun:test";

import { readClientConfigForSpec, type ClientSpec } from "../../src/admin/migration/client-config.ts";
import { assessCutoverReadiness } from "../../src/admin/migration/cutover-readiness.ts";

const fixtureRoot = mkdtempSync(join(tmpdir(), "datacore-runtime-repoint-"));
const workspaceRoot = join(fixtureRoot, "workspace");
const homeRoot = join(fixtureRoot, "home");
const runtimeUrl = "http://127.0.0.1:43123/mcp";
const runtimeDir = join(import.meta.dir, "../..");

afterAll(() => {
  rmSync(fixtureRoot, { force: true, recursive: true });
});

function writeFixture(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents, "utf8");
}

function auditSpec(spec: ClientSpec) {
  const config = readClientConfigForSpec(spec);
  return assessCutoverReadiness({
    config: config.config,
    expectedUrl: runtimeUrl,
    requiredTools: ["get_tasks", "log_event", "search", "warm_start"],
    serverName: "datacore",
  });
}

describe("runtime client repoint helper", () => {
  test("rewrites the real client switch set to runtime-primary HTTP MCP", () => {
    writeFixture(
      join(workspaceRoot, ".mcp.json"),
      JSON.stringify(
        {
          mcpServers: {
            datacore: {
              command: "/Users/test/scripts/run-datacore-mcp.sh",
            },
          },
        },
        null,
        2,
      ),
    );
    writeFixture(
      join(workspaceRoot, ".vscode/mcp.json"),
      JSON.stringify(
        {
          servers: {
            datacore: {
              command: "/Users/test/scripts/run-datacore-mcp.sh",
            },
          },
        },
        null,
        2,
      ),
    );
    writeFixture(
      join(homeRoot, ".claude.json"),
      JSON.stringify(
        {
          projects: {
            [workspaceRoot]: {
              mcpServers: {
                datacore: {
                  command: "/Users/test/scripts/run-datacore-mcp.sh",
                },
              },
            },
          },
        },
        null,
        2,
      ),
    );
    writeFixture(
      join(homeRoot, ".copilot/mcp-config.json"),
      JSON.stringify(
        {
          mcpServers: {
            datacore: {
              command: "/Users/test/scripts/run-datacore-mcp.sh",
            },
          },
        },
        null,
        2,
      ),
    );
    writeFixture(
      join(homeRoot, ".cursor/mcp.json"),
      JSON.stringify(
        {
          mcpServers: {
            datacore: {
              command: "/Users/test/scripts/run-datacore-mcp.sh",
            },
          },
        },
        null,
        2,
      ),
    );
    writeFixture(
      join(homeRoot, ".gemini/settings.json"),
      JSON.stringify(
        {
          mcpServers: {
            agentcore: {
              command: "/opt/homebrew/bin/agentcore",
            },
          },
        },
        null,
        2,
      ),
    );
    writeFixture(
      join(homeRoot, ".codex/config.toml"),
      [
        'model = "gpt-5.4"',
        "",
        "[mcp_servers.datacore]",
        'command = "/Users/test/.codex/run-datacore-mcp.sh"',
        "",
        "[mcp_servers.datacore.tools.log_event]",
        'approval_mode = "approve"',
        "",
      ].join("\n"),
    );
    writeFixture(
      join(workspaceRoot, ".codex/config.toml"),
      [
        '[mcp_servers.datacore]',
        'command = "/Users/test/.codex/run-datacore-mcp.sh"',
        "",
        '[mcp_servers.datacore.tools.log_event]',
        'approval_mode = "approve"',
        "",
      ].join("\n"),
    );

    const result = Bun.spawnSync(
      [
        "bun",
        "run",
        "scripts/repoint-runtime-mcp-clients.ts",
        "--apply",
        "--workspace-root",
        workspaceRoot,
        "--claude-project-path",
        workspaceRoot,
        "--runtime-url",
        runtimeUrl,
        "--token-env-var",
        "DATACORE_MCP_BEARER_TOKEN",
        "--backup-dir",
        join(fixtureRoot, "backups"),
      ],
      {
        cwd: runtimeDir,
        env: {
          ...process.env,
          DATACORE_MCP_BEARER_TOKEN: "test-token",
          HOME: homeRoot,
        },
        stderr: "pipe",
        stdout: "pipe",
      },
    );

    expect(result.exitCode).toBe(0);

    const codexConfig = readFileSync(join(homeRoot, ".codex/config.toml"), "utf8");
    expect(codexConfig).toContain('[mcp_servers.datacore]');
    expect(codexConfig).toContain(`url = "${runtimeUrl}"`);
    expect(codexConfig).toContain('http_headers = { Authorization = "Bearer test-token" }');
    expect(codexConfig).toContain('[mcp_servers.datacore.tools.log_event]');
    const codexProjectConfig = readFileSync(join(workspaceRoot, ".codex/config.toml"), "utf8");
    expect(codexProjectConfig).toContain(`url = "${runtimeUrl}"`);
    expect(codexProjectConfig).toContain(
      'http_headers = { Authorization = "Bearer test-token" }',
    );

    const specs: ClientSpec[] = [
      {
        client: "claude_code",
        format: "json",
        path: join(workspaceRoot, ".mcp.json"),
        serverName: "datacore",
      },
      {
        client: "claude_project",
        format: "claude-project-json",
        path: join(homeRoot, ".claude.json"),
        projectPath: workspaceRoot,
        serverName: "datacore",
      },
      {
        client: "codex",
        format: "toml",
        path: join(homeRoot, ".codex/config.toml"),
        serverName: "datacore",
      },
      {
        client: "codex_project",
        format: "toml",
        path: join(workspaceRoot, ".codex/config.toml"),
        serverName: "datacore",
      },
      {
        client: "copilot",
        format: "jsonc",
        path: join(homeRoot, ".copilot/mcp-config.json"),
        serverName: "datacore",
      },
      {
        client: "cursor",
        format: "json",
        path: join(homeRoot, ".cursor/mcp.json"),
        serverName: "datacore",
      },
      {
        client: "gemini",
        format: "json",
        path: join(homeRoot, ".gemini/settings.json"),
        serverName: "datacore",
      },
      {
        client: "vscode_workspace",
        format: "vscode-mcp-json",
        path: join(workspaceRoot, ".vscode/mcp.json"),
        serverName: "datacore",
      },
    ];

    for (const spec of specs) {
      const report = auditSpec(spec);
      expect(report.status).toBe("ok");
      expect(report.config.status).toBe("ok");
      expect(report.tools.status).toBe("ok");
    }
  });
});
