import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";

import { requireValue } from "@datacore/workspace-tooling/cli-args";
import { resolvePath } from "../../paths.ts";
import { readShellEnvFileOrEmpty } from "@datacore/workspace-tooling/env-file";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";

import { createAuditSummary, createMissingReportSummary } from "./builders";
import { writeJsonAndLog } from "../../json.ts";
import { runtimeMcpUrlForBaseUrl } from "../../http/urls.ts";
import { spawnCapturedCommand, writeCapturedCommandStreams } from "../../process.ts";

interface AuditOptions {
  readonly clients: readonly string[];
  readonly expectedUrl: string;
  readonly requiredTools: string;
  readonly workspaceRoot: string;
  readonly claudeProjectPath: string;
  readonly outputDir: string;
}

const PLATFORM_ROOT = process.env.DATACORE_PLATFORM_ROOT ?? process.cwd();
const RUNTIME_DIR = join(PLATFORM_ROOT, "services", "runtime");
const WORKSPACE_ROOT_DEFAULT = resolve(PLATFORM_ROOT, "..");

function resolveRuntimeMcpUrl(rootEnv: Record<string, string>): string {
  const directBase = process.env.DATACORE_RUNTIME_URL?.trim()
    ?? process.env.DATACORE_HTTP_BASE_URL?.trim()
    ?? rootEnv.DATACORE_RUNTIME_URL?.trim()
    ?? rootEnv.DATACORE_HTTP_BASE_URL?.trim();
  const port = process.env.DATACORE_HTTP_PORT?.trim() ?? rootEnv.DATACORE_HTTP_PORT?.trim();
  const resolvedBase = directBase ?? (port ? `http://${LOCAL_LOOPBACK_HOST}:${port}` : undefined);
  if (!resolvedBase) {
    throw new Error("DATACORE_RUNTIME_URL or DATACORE_HTTP_BASE_URL or DATACORE_HTTP_PORT must be set explicitly (in process env or root .env).");
  }
  return runtimeMcpUrlForBaseUrl(resolvedBase);
}

function usage(): string {
  return `Usage: bash scripts/cutover-audit-bundle.sh [options]

Options:
  --client <name>              Limit the cutover window to one client. Repeat as needed.
  --expected-url <url>         Expected Runtime MCP URL. Default: derived from DATACORE_RUNTIME_URL or DATACORE_HTTP_PORT.
  --required-tools <path>      Required-tools JSON file.
  --workspace-root <path>      Workspace root used for .mcp.json, .codex/, and .vscode/mcp.json lookup.
  --claude-project-path <path> Claude project path used for ~/.claude.json lookup.
  --output-dir <path>          Artifact directory. Default: .tmp/cutover-audit-bundle
  --help                       Show this help text.`;
}

function parseAuditOptions(argv: readonly string[]): AuditOptions | "help" {
  const rootEnv = readShellEnvFileOrEmpty(join(PLATFORM_ROOT, ".env"));
  const clients: string[] = [];
  const mutable = {
    expectedUrl: process.env.DATACORE_CUTOVER_EXPECTED_URL ?? resolveRuntimeMcpUrl(rootEnv),
    requiredTools: process.env.DATACORE_CUTOVER_REQUIRED_TOOLS ?? join(RUNTIME_DIR, "docs", "operations", "examples", "runtime-public-tools.json"),
    workspaceRoot: process.env.DATACORE_WORKSPACE_ROOT ?? WORKSPACE_ROOT_DEFAULT,
    claudeProjectPath: process.env.DATACORE_CLAUDE_PROJECT_PATH ?? WORKSPACE_ROOT_DEFAULT,
    outputDir: process.env.DATACORE_CUTOVER_AUDIT_OUTPUT_DIR ?? join(PLATFORM_ROOT, ".tmp", "cutover-audit-bundle"),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help") return "help";
    if (arg === "--client") clients.push(requireValue(argv, index));
    else if (arg === "--expected-url") mutable.expectedUrl = requireValue(argv, index);
    else if (arg === "--required-tools") mutable.requiredTools = requireValue(argv, index);
    else if (arg === "--workspace-root") mutable.workspaceRoot = requireValue(argv, index);
    else if (arg === "--claude-project-path") mutable.claudeProjectPath = requireValue(argv, index);
    else if (arg === "--output-dir") mutable.outputDir = requireValue(argv, index);
    else throw new Error(`Unknown option: ${arg}`);
    index += 1;
  }
  return {
    clients,
    expectedUrl: mutable.expectedUrl,
    requiredTools: resolvePath(mutable.requiredTools),
    workspaceRoot: resolvePath(mutable.workspaceRoot),
    claudeProjectPath: resolvePath(mutable.claudeProjectPath),
    outputDir: resolvePath(mutable.outputDir),
  };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  try {
    const options = parseAuditOptions(argv);
    if (options === "help") {
      console.log(usage());
      return 0;
    }

    mkdirSync(options.outputDir, { recursive: true });
    const rawReportPath = join(options.outputDir, "runtime-cutover-audit-set.json");
    const auditStdoutPath = join(options.outputDir, "runtime-cutover-audit-set.stdout.json");
    const auditStderrPath = join(options.outputDir, "runtime-cutover-audit-set.stderr.txt");
    const summaryPath = join(options.outputDir, "summary.json");

    const child = spawnCapturedCommand(
      [
        "bun",
        "run",
        "cutover:audit-set",
        "--",
        "--expected-url",
        options.expectedUrl,
        "--required-tools",
        options.requiredTools,
        "--claude-project-path",
        options.claudeProjectPath,
        "--output",
        rawReportPath,
      ],
      {
        cwd: RUNTIME_DIR,
        env: { ...process.env, DATACORE_WORKSPACE_ROOT: options.workspaceRoot },
      },
    );
    writeCapturedCommandStreams(child, auditStdoutPath, auditStderrPath);

    if (!existsSync(rawReportPath)) {
      writeJsonAndLog(summaryPath, createMissingReportSummary({
        summaryPath,
        expectedUrl: options.expectedUrl,
        requiredToolsPath: options.requiredTools,
        rawReportPath,
        auditStdoutPath,
        auditStderrPath,
        auditExitCode: child.status ?? 1,
      }));
      return child.status ?? 1;
    }

    const payload = createAuditSummary({
      rawReportPath,
      summaryPath,
      expectedUrl: options.expectedUrl,
      requiredToolsPath: options.requiredTools,
      auditStdoutPath,
      auditStderrPath,
      requestedClients: [...options.clients],
    });
    writeJsonAndLog(summaryPath, payload);
    return payload.status === "ok" ? 0 : 2;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}
