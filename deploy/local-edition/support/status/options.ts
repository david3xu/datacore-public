import { buildLocalRuntimeMcpUrl } from '../local-loopback';
import {
  COORDINATOR_CONTAINER_NAME_DEFAULT,
  DEFAULT_MCP_TIMEOUT_MS,
  DEFAULT_WATCH_INTERVAL_SECONDS,
  ENV_CLAUDE_DESKTOP_TOKEN,
  ENV_COORDINATOR_CONTAINER_NAME,
  ENV_DATACORE_HOME,
  ENV_RUNTIME_CONTAINER_NAME,
  ENV_RUNTIME_HTTP_PORT,
  ENV_STATUS_PROJECT,
  EXIT_HAS_UNRESOLVABLE_BLOCKER,
  EXIT_OK,
  EXIT_RUNTIME_UNREACHABLE,
  EXIT_USAGE_ERROR,
  MAX_WATCH_INTERVAL_SECONDS,
  MIN_WATCH_INTERVAL_SECONDS,
  RUNTIME_CONTAINER_NAME_DEFAULT,
  type CliOptions,
  type ResolvedConfig,
} from './contracts';

function parsePositiveInt(rawValue: string | undefined, flagName: string): number {
  if (!rawValue) throw new Error(`${flagName} requires a value.`);
  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${flagName} must be a positive integer.`);
  }
  return parsed;
}

function parseIntervalSeconds(rawValue: string | undefined): number {
  const parsed = parsePositiveInt(rawValue, "--interval-seconds");
  if (parsed < MIN_WATCH_INTERVAL_SECONDS || parsed > MAX_WATCH_INTERVAL_SECONDS) {
    throw new Error(
      `--interval-seconds must be between ${MIN_WATCH_INTERVAL_SECONDS} and ${MAX_WATCH_INTERVAL_SECONDS}.`,
    );
  }
  return parsed;
}

export function parseOptions(argv: readonly string[]): CliOptions {
  let project: string | undefined;
  let json = false;
  let mcpTimeoutMs = DEFAULT_MCP_TIMEOUT_MS;
  let watch = false;
  let intervalSeconds = DEFAULT_WATCH_INTERVAL_SECONDS;
  let maxIterations: number | null = null;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--project") {
      const value = argv[index + 1];
      if (!value) throw new Error("--project requires a value.");
      project = value;
      index += 1;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--mcp-timeout-ms") {
      mcpTimeoutMs = parsePositiveInt(argv[index + 1], "--mcp-timeout-ms");
      index += 1;
    } else if (arg === "--watch" || arg === "-w") {
      watch = true;
    } else if (arg === "--interval-seconds") {
      intervalSeconds = parseIntervalSeconds(argv[index + 1]);
      index += 1;
    } else if (arg === "--max-iterations") {
      maxIterations = parsePositiveInt(argv[index + 1], "--max-iterations");
      index += 1;
    } else if (arg === "--help" || arg === "-h") {
      throw new HelpRequested();
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  if (maxIterations !== null && !watch) {
    throw new Error("--max-iterations requires --watch.");
  }

  return { project, json, mcpTimeoutMs, watch, intervalSeconds, maxIterations };
}

export class HelpRequested extends Error {
  constructor() {
    super("help requested");
  }
}

export function helpText(): string {
  return [
    "Usage: datacore-status [--project <name>] [--json] [--mcp-timeout-ms <n>]",
    "                       [--watch [--interval-seconds <n>] [--max-iterations <n>]]",
    "",
    "Reads runtime state and prints a snapshot. Read-only; never writes events.",
    "",
    "  --watch              loop, refreshing every --interval-seconds (default 5).",
    "                       SIGINT exits cleanly. With --json, emits one NDJSON",
    "                       line per iteration (suitable for `tee -a status.log`).",
    "  --max-iterations <n> exit after N iterations. Useful in tests/cron wrappers.",
    "",
    `Exit ${EXIT_OK}: clean. Exit ${EXIT_HAS_UNRESOLVABLE_BLOCKER}: at least one task cannot dispatch under any executor profile.`,
    `Exit ${EXIT_USAGE_ERROR}: usage error. Exit ${EXIT_RUNTIME_UNREACHABLE}: runtime MCP unreachable.`,
  ].join("\n");
}

export function resolveConfig(env: NodeJS.ProcessEnv, options: CliOptions): ResolvedConfig {
  const port = env[ENV_RUNTIME_HTTP_PORT];
  if (!port || !port.trim()) {
    throw new Error(`${ENV_RUNTIME_HTTP_PORT} is not set; load bundle .env first.`);
  }
  const token = env[ENV_CLAUDE_DESKTOP_TOKEN];
  if (!token || !token.trim()) {
    throw new Error(`${ENV_CLAUDE_DESKTOP_TOKEN} is not set; load bundle client tokens first.`);
  }
  const datacoreHome = env[ENV_DATACORE_HOME];
  if (!datacoreHome || !datacoreHome.trim()) {
    throw new Error(`${ENV_DATACORE_HOME} is not set; load bundle .env first.`);
  }

  const project = (options.project ?? env[ENV_STATUS_PROJECT] ?? "").trim();
  if (!project) {
    throw new Error(`No project given. Pass --project or set ${ENV_STATUS_PROJECT}.`);
  }

  return {
    project,
    runtimeMcpUrl: buildLocalRuntimeMcpUrl(port.trim()),
    bearerToken: token.trim(),
    datacoreHome: datacoreHome.trim(),
    runtimeContainer: env[ENV_RUNTIME_CONTAINER_NAME]?.trim() || RUNTIME_CONTAINER_NAME_DEFAULT,
    coordinatorContainer: env[ENV_COORDINATOR_CONTAINER_NAME]?.trim() || COORDINATOR_CONTAINER_NAME_DEFAULT,
    mcpTimeoutMs: options.mcpTimeoutMs,
    json: options.json,
  };
}
