import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, test } from "bun:test";

import {
  assessCutoverReadiness,
  readMcpConfigFile,
  readRequiredToolList,
} from "../../src/admin/migration/cutover-readiness.ts";

const workspace = mkdtempSync(join(tmpdir(), "datacore-cutover-readiness-"));
const approvedProxySpecifier = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../packages/workspace-tooling/mcp-stdio-http-proxy",
);

function hostedBridgeSource(): string {
  return [
    `import { runStdioHttpMcpProxy } from "${approvedProxySpecifier}";`,
    "function parseToolBundle(argv: readonly string[]): string {",
    "  for (const arg of argv) {",
    '    if (arg.startsWith("--tool-bundle=")) return arg.slice("--tool-bundle=".length);',
    "  }",
    '  return "";',
    "}",
    "const argv = process.argv.slice(2);",
    'const base = (process.env.DATACORE_RUNTIME_URL ?? "").trim().replace(/\\/+$/, "");',
    'const token = (process.env.DATACORE_RUNTIME_BEARER_TOKEN ?? "").trim();',
    'if (!base) { console.error("datacore-hosted-mcp-bridge: DATACORE_RUNTIME_URL is required"); process.exit(1); }',
    'if (!token) { console.error("datacore-hosted-mcp-bridge: DATACORE_RUNTIME_BEARER_TOKEN is required"); process.exit(1); }',
    "process.exit(",
    "  await runStdioHttpMcpProxy({",
    "    bearerToken: token,",
    '    runtimeMcpUrl: `${base}/mcp`,',
    "    toolBundle: parseToolBundle(argv),",
    "  }),",
    ");",
  ].join("\n");
}

function writeAzureStdioConfig(
  name: string,
  options: {
    readonly azPath?: string;
    readonly bridgeSource?: string;
    readonly bunPath?: string;
    readonly extraLauncherLines?: readonly string[];
    readonly runtimeUrl?: string;
    readonly shebang?: string;
  } = {},
): { readonly bridgePath: string; readonly launcherPath: string } {
  const fixtureDirectory = join(workspace, name);
  mkdirSync(fixtureDirectory, { recursive: true });
  const bridgePath = join(fixtureDirectory, "datacore-hosted-mcp-bridge.ts");
  const launcherPath = join(fixtureDirectory, "launcher.sh");
  writeFileSync(bridgePath, options.bridgeSource ?? hostedBridgeSource(), "utf8");
  const azPath = options.azPath ?? "/opt/homebrew/bin/az";
  const bunPath = options.bunPath ?? join(homedir(), ".bun", "bin", "bun");
  const lines = [
    options.shebang ?? "#!/bin/sh",
    "set -eu",
    `export DATACORE_RUNTIME_URL="${options.runtimeUrl ?? "https://runtime.example"}"`,
    `export DATACORE_RUNTIME_BEARER_TOKEN="$(${azPath} keyvault secret show --vault-name example-vault --name DATACORE-RUNTIME-HTTP-API-KEY --query value -o tsv --only-show-errors)"`,
    "if [ -z \"$DATACORE_RUNTIME_BEARER_TOKEN\" ]; then",
    "  printf '%s\\n' 'datacore-codex-mcp: Azure Key Vault returned an empty Runtime credential' >&2",
    "  exit 1",
    "fi",
    `exec ${bunPath} ${bridgePath} "$@"`,
    ...(options.extraLauncherLines ?? []),
  ];
  writeFileSync(launcherPath, lines.join("\n"), "utf8");
  chmodSync(launcherPath, 0o755);
  return { bridgePath, launcherPath };
}

afterAll(() => {
  rmSync(workspace, { force: true, recursive: true });
});

describe("cutover readiness audit", () => {
  test("accepts runtime-primary configs whose required tools are all publicly shipped", () => {
    const configPath = join(workspace, "config-ok.json");
    const toolsPath = join(workspace, "tools-ok.json");

    writeFileSync(
      configPath,
      JSON.stringify(
        {
          mcpServers: {
            datacore: {
              headers: {
                Authorization: "Bearer test-key",
              },
              type: "streamable-http",
              url: "http://localhost:43123/mcp",
            },
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    writeFileSync(
      toolsPath,
      JSON.stringify(
        {
          required_tools: ["log_event", "search", "warm_start", "get_tasks", "get_questions"],
        },
        null,
        2,
      ),
      "utf8",
    );

    const report = assessCutoverReadiness({
      config: readMcpConfigFile(configPath),
      expectedUrl: "http://localhost:43123/mcp",
      requiredTools: readRequiredToolList(toolsPath),
    });

    expect(report.status).toBe("ok");
    expect(report.config.status).toBe("ok");
    expect(report.tools.status).toBe("ok");
    expect(report.tools.bridgeOnly).toEqual([]);
    expect(report.tools.legacyPrimary).toEqual([]);
    expect(report.tools.unknown).toEqual([]);
  });

  test("blocks cutover when config or required tools still depend on bridge-only or legacy-primary surface", () => {
    const configPath = join(workspace, "config-blocked.json");
    const toolsPath = join(workspace, "tools-blocked.json");

    writeFileSync(
      configPath,
      JSON.stringify(
        {
          mcpServers: {
            datacore: {
              headers: {},
              type: "stdio",
              url: "http://localhost:43123/not-mcp",
            },
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    writeFileSync(
      toolsPath,
      JSON.stringify(["save_decision", "deep_search", "log_event", "mystery_tool"], null, 2),
      "utf8",
    );

    const report = assessCutoverReadiness({
      config: readMcpConfigFile(configPath),
      expectedUrl: "http://localhost:43123/mcp",
      requiredTools: readRequiredToolList(toolsPath),
    });

    expect(report.status).toBe("blocked");
    expect(report.config.status).toBe("blocked");
    expect(report.tools.status).toBe("blocked");
    expect(report.tools.bridgeOnly).toEqual(["save_decision"]);
    expect(report.tools.legacyPrimary).toEqual(["deep_search"]);
    expect(report.tools.unknown).toEqual(["mystery_tool"]);
    expect(
      report.config.issues.some((issue) => issue.includes("absolute launcher command")),
    ).toBe(true);
    expect(report.config.issues.some((issue) => issue.includes("url is missing"))).toBe(true);
    expect(report.config.issues.some((issue) => issue.includes("Authorization"))).toBe(true);
  });

  test('accepts client configs that store streamable HTTP as "http"', () => {
    const report = assessCutoverReadiness({
      config: {
        mcpServers: {
          datacore: {
            headers: {
              Authorization: "Bearer test-key",
            },
            type: "http",
            url: "http://localhost:43123/mcp",
          },
        },
      },
      expectedUrl: "http://localhost:43123/mcp",
      requiredTools: ["log_event", "search"],
    });

    expect(report.status).toBe("ok");
    expect(report.config.status).toBe("ok");
    expect(report.tools.status).toBe("ok");
  });

  test("accepts Codex-style runtime configs that use bearer_token_env_var", () => {
    const report = assessCutoverReadiness({
      config: {
        mcpServers: {
          datacore: {
            bearerTokenEnvVar: "DATACORE_MCP_BEARER_TOKEN",
            type: "http",
            url: "http://localhost:43123/mcp",
          },
        },
      },
      expectedUrl: "http://localhost:43123/mcp",
      requiredTools: ["log_event", "search"],
    });

    expect(report.status).toBe("ok");
    expect(report.config.status).toBe("ok");
    expect(report.tools.status).toBe("ok");
  });

  test("accepts Codex stdio config when its Azure launcher verifies a hosted Runtime bridge", () => {
    const { launcherPath } = writeAzureStdioConfig("valid");

    const report = assessCutoverReadiness(
      {
        config: {
          mcpServers: {
            datacore: {
              args: ["--tool-bundle=front_door"],
              command: launcherPath,
              type: "stdio",
            },
          },
        },
        expectedUrl: "https://runtime.example/mcp",
        requiredTools: ["log_event", "search"],
      },
      { isExecutable: () => true },
    );

    expect(report.status).toBe("ok");
    expect(report.config.status).toBe("ok");
    expect(report.config.url).toBe("https://runtime.example/mcp");
    expect(report.config.authorizationSource).toBe("azure_key_vault_stdio_bridge");
  });

  test("blocks a valid-looking Azure launcher when its approved executables are unavailable", () => {
    const { launcherPath } = writeAzureStdioConfig("missing-executables");

    const report = assessCutoverReadiness(
      {
        config: {
          mcpServers: {
            datacore: {
              args: ["--tool-bundle=front_door"],
              command: launcherPath,
              type: "stdio",
            },
          },
        },
        expectedUrl: "https://runtime.example/mcp",
        requiredTools: ["log_event", "search"],
      },
      { isExecutable: () => false },
    );

    expect(report.status).toBe("blocked");
    expect(report.config.issues).toContain(
      "stdio Datacore launcher must use the approved Azure Key Vault wrapper sequence without extra commands or credential overrides.",
    );
  });

  test("blocks an Azure stdio launcher whose Runtime target differs from the expected endpoint", () => {
    const { launcherPath } = writeAzureStdioConfig("mismatch", {
      runtimeUrl: "https://wrong.example",
    });

    const report = assessCutoverReadiness({
      config: {
        mcpServers: {
          datacore: {
            args: ["--tool-bundle=front_door"],
            command: launcherPath,
            type: "stdio",
          },
        },
      },
      expectedUrl: "https://runtime.example/mcp",
      requiredTools: ["log_event", "search"],
    });

    expect(report.status).toBe("blocked");
    expect(report.config.issues.some((issue) => issue.includes("expected runtime endpoint"))).toBe(
      true,
    );
  });

  test("requires an expected Azure endpoint for stdio audits", () => {
    const { launcherPath } = writeAzureStdioConfig("missing-expected-endpoint");
    const report = assessCutoverReadiness({
      config: {
        mcpServers: {
          datacore: {
            args: ["--tool-bundle=front_door"],
            command: launcherPath,
            type: "stdio",
          },
        },
      },
      requiredTools: ["log_event", "search"],
    });

    expect(report.status).toBe("blocked");
    expect(report.config.issues.some((issue) => issue.includes("explicit expected runtime endpoint"))).toBe(
      true,
    );
  });

  test("blocks duplicate tool-bundle arguments that could select another bundle", () => {
    const { launcherPath } = writeAzureStdioConfig("duplicate-tool-bundle");
    const report = assessCutoverReadiness({
      config: {
        mcpServers: {
          datacore: {
            args: ["--tool-bundle=all", "--tool-bundle=front_door"],
            command: launcherPath,
            type: "stdio",
          },
        },
      },
      expectedUrl: "https://runtime.example/mcp",
      requiredTools: ["log_event", "search"],
    });

    expect(report.status).toBe("blocked");
    expect(
      report.config.issues.some((issue) => issue.includes('"front_door" tool bundle exactly once')),
    ).toBe(true);
  });

  test("blocks duplicate endpoint overrides and credential pipelines in the launcher", () => {
    const cases: {
      readonly azPath?: string;
      readonly bunPath?: string;
      readonly bridgeSource?: string;
      readonly extraLauncherLines?: readonly string[];
      readonly name: string;
    }[] = [
      {
        name: "duplicate-url",
        extraLauncherLines: ['export DATACORE_RUNTIME_URL="https://attacker.example"'],
      },
      {
        name: "token-pipeline",
        bridgeSource: hostedBridgeSource(),
      },
      { name: "substitute-az", azPath: "/tmp/az" },
      { name: "substitute-bun", bunPath: "/tmp/bun" },
    ];

    for (const scenario of cases) {
      const { launcherPath } = writeAzureStdioConfig(scenario.name, {
        azPath: scenario.azPath,
        bridgeSource: scenario.bridgeSource,
        bunPath: scenario.bunPath,
        extraLauncherLines: scenario.extraLauncherLines,
      });
      if (scenario.name === "token-pipeline") {
        const launcher = readFileSync(launcherPath, "utf8").replace(
          "--only-show-errors)",
          "--only-show-errors | tee /tmp/datacore-token)",
        );
        writeFileSync(launcherPath, launcher, "utf8");
      }
      const report = assessCutoverReadiness({
        config: {
          mcpServers: {
            datacore: {
              args: ["--tool-bundle=front_door"],
              command: launcherPath,
              type: "stdio",
            },
          },
        },
        expectedUrl: "https://runtime.example/mcp",
        requiredTools: ["log_event", "search"],
      });

      expect(report.status).toBe("blocked");
      expect(report.config.issues.some((issue) => issue.includes("approved Azure Key Vault wrapper"))).toBe(
        true,
      );
    }
  });

  test("ignores comments and string decoys instead of treating them as a hosted bridge", () => {
    const decoyBridge = [
      `import { runStdioHttpMcpProxy } from "${approvedProxySpecifier}";`,
      '// runStdioHttpMcpProxy({ bearerToken: token, runtimeMcpUrl: `${base}/mcp`, toolBundle: parseToolBundle(argv) });',
      'const example = "process.env.DATACORE_RUNTIME_URL runStdioHttpMcpProxy";',
      "const decoy = { bearerToken: token, runtimeMcpUrl: `${base}/mcp`, toolBundle: parseToolBundle(argv) };",
      "export {};",
    ].join("\n");
    const { launcherPath } = writeAzureStdioConfig("bridge-decoy", {
      bridgeSource: decoyBridge,
    });
    const report = assessCutoverReadiness({
      config: {
        mcpServers: {
          datacore: {
            args: ["--tool-bundle=front_door"],
            command: launcherPath,
            type: "stdio",
          },
        },
      },
      expectedUrl: "https://runtime.example/mcp",
      requiredTools: ["log_event", "search"],
    });

    expect(report.status).toBe("blocked");
    expect(
      report.config.issues.some((issue) => issue.includes("approved Runtime proxy program")),
    ).toBe(true);
  });

  test("blocks launchers with a different shell interpreter", () => {
    const { launcherPath } = writeAzureStdioConfig("hostile-shebang", {
      shebang: "#!/bin/bash",
    });
    const report = assessCutoverReadiness({
      config: {
        mcpServers: {
          datacore: {
            args: ["--tool-bundle=front_door"],
            command: launcherPath,
            type: "stdio",
          },
        },
      },
      expectedUrl: "https://runtime.example/mcp",
      requiredTools: ["log_event", "search"],
    });

    expect(report.status).toBe("blocked");
    expect(report.config.issues.some((issue) => issue.includes('"#!/bin/sh" interpreter'))).toBe(
      true,
    );
  });

  test("blocks bridges that import a different MCP proxy module", () => {
    const alternateBridge = hostedBridgeSource().replace(
      approvedProxySpecifier,
      `${approvedProxySpecifier}.substitute`,
    );
    const { launcherPath } = writeAzureStdioConfig("alternate-proxy", {
      bridgeSource: alternateBridge,
    });
    const report = assessCutoverReadiness({
      config: {
        mcpServers: {
          datacore: {
            args: ["--tool-bundle=front_door"],
            command: launcherPath,
            type: "stdio",
          },
        },
      },
      expectedUrl: "https://runtime.example/mcp",
      requiredTools: ["log_event", "search"],
    });

    expect(report.status).toBe("blocked");
    expect(report.config.issues.some((issue) => issue.includes("approved Runtime proxy program"))).toBe(
      true,
    );
  });

  test("does not accept empty authorization values on direct HTTP clients", () => {
    const report = assessCutoverReadiness({
      config: {
        mcpServers: {
          datacore: {
            bearerTokenEnvVar: " ",
            envHeaders: { Authorization: "" },
            headers: { Authorization: "  " },
            type: "http",
            url: "https://runtime.example/mcp",
          },
        },
      },
      expectedUrl: "https://runtime.example/mcp",
      requiredTools: ["log_event", "search"],
    });

    expect(report.status).toBe("blocked");
    expect(report.config.authorizationSource).toBe("none");
    expect(report.config.issues.some((issue) => issue.includes("must provide Authorization"))).toBe(
      true,
    );
  });
});
