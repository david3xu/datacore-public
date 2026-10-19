#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import {
  accessSync,
  chmodSync,
  constants as fsConstants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { parseEnvFile } from "@datacore/workspace-tooling/env-file";
import { waitForReady } from "@datacore/workspace-tooling/http-readiness";

import { ensureAzureCliEnv } from "./azure-cli-env";
import { ensureLocalEnv, envValue, inheritOperatorState, inheritOperatorStateFiles } from "./install-env-config";
import {
  copyPrivateFile,
  ensureWorkerPresence,
  missingWorkerTokenAgentIds,
  setWorkerToken,
  upsertLifecycleOperatorWorker,
  writeAzureWorkerRegistry,
} from "./worker-registry-config";
import { renderCoordinatorEnv, renderGatewayEnv, upsertEnvValue } from "./service-env-config";
import {
  AGENT_TOKEN_SCOPES,
  BRIDGE_TOKEN_SCOPES,
  COORDINATOR_TOKEN_SCOPES,
  GATEWAY_CALLER_TOKEN_SCOPES,
  GATEWAY_TOKEN_SCOPES,
  WORKER_TOKEN_SCOPES,
} from "./install-token-scopes";
import { writeLitellmConfig, writeLitellmEnv } from "./generate-litellm-config";
import { promoteCurrentSymlink } from "./install-symlink-promotion";
import { migrateAllCodexConfigs } from "./migrate-codex-mcp-shape";
import {
  AZURE_CLI_ENV_RELATIVE,
  AZURE_WORKER_REGISTRY_RELATIVE,
  CLIENT_TOKENS_ENV_RELATIVE,
  COORDINATOR_ENV_RELATIVE,
  GATEWAY_ENV_RELATIVE,
  buildBundlePath,
} from "./local-bundle-paths";
import {
  buildDefaultLocalHome,
} from "./local-compose";
import { buildLocalHttpBaseUrl, buildLocalReadyUrl } from "./local-loopback";
import { buildPresencePath, buildRegistryPath } from "./local-runtime-state";
import {
  composeCommand,
  composeEnv,
  composeWorkspacePath,
  mirrorBundleToComposeWorkspace,
} from "./local-compose-command";
import { readInstallEnv, type InstallEnv } from "./install-env";
import {
  captureCommand as capture,
  defaultRunner,
  jsonFieldFromText,
  requireCommand,
  runCommand as run,
  type CommandResult,
  type CommandRunner,
} from "./local-process";
import { startHostWorkerBridge } from "./start-host-worker-bridge";
import { writeLocalClaudeDesktopConfig } from "./write-claude-desktop-config";
import { runDoctorGate } from "./doctor-gate";
import { readLastGoodBundle, writeLastGoodBundle } from "./install-snapshot";
import { formatPreflightReport, runInstallPreflight } from "./install-preflight";

export interface InstallPaths {
  readonly bundleDir: string;
  readonly datacoreHomeDefault: string;
}

interface InstallLocalEditionDeps {
  readonly startHostWorkerBridge?: (bundleDir: string, runner: CommandRunner) => void;
  readonly writeClaudeDesktopConfig?: (bundleDir: string) => void;
}

export interface InstallLocalEditionOptions {
  readonly upgrade?: boolean;
}

export function parseInstallArgv(argv: readonly string[]): InstallLocalEditionOptions {
  const upgrade = argv.includes("--upgrade");
  const extras = argv.filter((arg) => arg !== "--upgrade");
  if (extras.length > 0) {
    throw new Error(`Unknown install argument(s): ${extras.join(", ")}`);
  }
  return { upgrade };
}

export interface InstallTokens {
  readonly coordinator: string;
  readonly worker: string;
  readonly gateway: string;
  readonly caller: string;
  readonly claudeDesktop: string;
  readonly claudeCode: string;
}

function requireParsedValue(values: Record<string, string>, path: string, key: string): string {
  const value = values[key]?.trim();
  if (!value) throw new Error(`Missing ${key} in ${path}.`);
  return value;
}

export function shouldReuseExistingTokens(bundleDir: string): boolean {
  return existsSync(buildBundlePath(bundleDir, CLIENT_TOKENS_ENV_RELATIVE))
    && existsSync(buildBundlePath(bundleDir, COORDINATOR_ENV_RELATIVE))
    && existsSync(buildBundlePath(bundleDir, GATEWAY_ENV_RELATIVE))
    && readFileSync(buildBundlePath(bundleDir, COORDINATOR_ENV_RELATIVE), "utf8").length > 0
    && readFileSync(buildBundlePath(bundleDir, GATEWAY_ENV_RELATIVE), "utf8").length > 0;
}

function compose(bundleDir: string, args: readonly string[], runner: CommandRunner): void {
  const command = composeCommand(bundleDir, args, runner);
  run(command.command, command.args, runner, command.cwd, composeEnv(bundleDir));
}

function composeCapture(bundleDir: string, args: readonly string[], runner: CommandRunner): string {
  const command = composeCommand(bundleDir, args, runner);
  return capture(command.command, command.args, runner, command.cwd, composeEnv(bundleDir));
}

function composeCaptureResult(bundleDir: string, args: readonly string[], runner: CommandRunner): CommandResult {
  const command = composeCommand(bundleDir, args, runner);
  return runner(command.command, command.args, { cwd: command.cwd, capture: true, env: composeEnv(bundleDir) });
}

const INSTALL_READINESS_MAX_ATTEMPTS = 60;
const INSTALL_READINESS_RETRY_DELAY_SECONDS = 2;

function waitForHttp(url: string, label: string, runner: CommandRunner): void {
  waitForReady(url, label, runner, {
    maxAttempts: INSTALL_READINESS_MAX_ATTEMPTS,
    retryDelaySeconds: INSTALL_READINESS_RETRY_DELAY_SECONDS,
  });
}

function createToken(bundleDir: string, agentId: string, scopes: string, runner: CommandRunner): string {
  const createArgs = [
    "-f",
    "docker-compose.yml",
    "exec",
    "-T",
    "runtime",
    "/app/datacore",
    "agent-create",
    "--agent-id",
    agentId,
    "--scopes",
    scopes,
  ] as const;
  const output = composeCaptureResult(bundleDir, createArgs, runner);
  if (output.status !== 0) {
    const detail = `${output.stdout ?? ""}\n${output.stderr ?? ""}`;
    if (!detail.includes(agentId) || !detail.includes("already exists")) {
      throw new Error(`Failed to create token for ${agentId}: ${detail.trim() || `exit code ${output.status ?? `signal ${output.signal}`}`}`);
    }
    composeCapture(bundleDir, [
      "-f",
      "docker-compose.yml",
      "exec",
      "-T",
      "runtime",
      "/app/datacore",
      "agent-revoke",
      "--agent-id",
      agentId,
    ], runner);
    return createToken(bundleDir, agentId, scopes, runner);
  }
  const outputText = output.stdout ?? "";
  if (!outputText.trim()) throw new Error(`Failed to create token for ${agentId}: empty Runtime CLI output.`);
  return jsonFieldFromText(outputText, "token");
}

function createNewTokens(bundleDir: string, env: InstallEnv, runner: CommandRunner): InstallTokens {
  return {
    coordinator: createToken(bundleDir, env.DATACORE_COORDINATOR_AGENT_ID, COORDINATOR_TOKEN_SCOPES, runner),
    worker: createToken(bundleDir, env.DATACORE_LOCAL_WORKER_AGENT_ID, WORKER_TOKEN_SCOPES, runner),
    gateway: createToken(bundleDir, env.DATACORE_GATEWAY_AGENT_ID, GATEWAY_TOKEN_SCOPES, runner),
    caller: createToken(bundleDir, env.DATACORE_GATEWAY_CALLER_AGENT_ID, GATEWAY_CALLER_TOKEN_SCOPES, runner),
    claudeDesktop: createToken(bundleDir, env.DATACORE_CLAUDE_DESKTOP_AGENT_ID, AGENT_TOKEN_SCOPES, runner),
    claudeCode: createToken(bundleDir, env.DATACORE_CLAUDE_CODE_AGENT_ID, AGENT_TOKEN_SCOPES, runner),
  };
}

function reuseTokens(bundleDir: string): InstallTokens {
  const clientTokens = parseEnvFile(buildBundlePath(bundleDir, CLIENT_TOKENS_ENV_RELATIVE));
  return {
    coordinator: envValue(buildBundlePath(bundleDir, COORDINATOR_ENV_RELATIVE), "DATACORE_RUNTIME_BEARER_TOKEN"),
    worker: envValue(buildBundlePath(bundleDir, COORDINATOR_ENV_RELATIVE), "WORKER_RUNTIME_TOKEN"),
    gateway: envValue(buildBundlePath(bundleDir, GATEWAY_ENV_RELATIVE), "DATACORE_RUNTIME_BEARER_TOKEN"),
    caller: envValue(join(bundleDir, ".env"), "GATEWAY_CALLER_TOKEN"),
    claudeDesktop: requireParsedValue(clientTokens, CLIENT_TOKENS_ENV_RELATIVE, "CLAUDE_DESKTOP_TOKEN"),
    claudeCode: requireParsedValue(clientTokens, CLIENT_TOKENS_ENV_RELATIVE, "CLAUDE_CODE_TOKEN"),
  };
}

function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, fsConstants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Give the bridge everything it needs to actually dispatch.
 *
 * A fresh install used to leave four values blank -- the Runtime URL, the bearer
 * token, the bridge identity and the agent CLI paths -- and every one of them
 * fails silently at a different stage. The instance comes up with containers
 * healthy, workers registered and doctor green, and cannot dispatch a single
 * task: intents are recorded and never claimed, and the coordinator escalates
 * with worker_launcher_not_live because the bridge could not resolve the agent
 * binary from its own environment and therefore advertised no launcher for it.
 *
 * The bridge identity and its token must be minted together: Runtime rejects an
 * outcome write whose source does not match the token's identity, and it does so
 * AFTER a worker has already spawned.
 */
export function configureBridgeDispatch(bundleDir: string, env: InstallEnv, runner: CommandRunner): void {
  const envPath = join(bundleDir, ".env");
  const agentId = parseEnvFile(envPath).DATACORE_WORKER_BRIDGE_AGENT_ID?.trim() || "host-worker-bridge";
  // Every supported Local Edition executor profile uses pull dispatch. An
  // inherited `false` leaves intents permanently unclaimed while the stack
  // otherwise looks healthy, so install owns this invariant.
  upsertEnvValue(envPath, "DATACORE_WORKER_BRIDGE_POLL_ENABLED", "true");
  upsertEnvValue(envPath, "DATACORE_WORKER_BRIDGE_AGENT_ID", agentId);
  upsertEnvValue(envPath, "DATACORE_RUNTIME_URL", buildLocalHttpBaseUrl(env.DATACORE_HTTP_PORT));
  upsertEnvValue(envPath, "DATACORE_RUNTIME_BEARER_TOKEN", createToken(bundleDir, agentId, BRIDGE_TOKEN_SCOPES, runner));

  // Resolve the agent CLIs against the operator's PATH now, while we have a
  // login shell, and pin the absolute paths. The bridge runs from a script or a
  // launch agent whose PATH is narrower; an unresolvable binary makes it drop
  // that whole worker family from presence without logging anything.
  for (const [variable, binary] of [
    ["DATACORE_CLAUDE_CODE_BIN", "claude"],
    ["DATACORE_CODEX_BIN", "codex"],
  ] as const) {
    const existing = parseEnvFile(envPath)[variable]?.trim();
    if (existing && isExecutableFile(existing)) continue;
    if (existing) {
      console.warn(`[install] ${variable} points at a missing or non-executable file (${existing}); resolving ${binary} again.`);
    }
    const resolved = runner("sh", ["-lc", `command -v ${binary} || true`], { capture: true });
    const path = (resolved.stdout ?? "").trim().split("\n")[0];
    if (path && isExecutableFile(path)) upsertEnvValue(envPath, variable, path);
    else console.warn(`[install] ${binary} not found on PATH; ${variable} left unset and that worker family will not be dispatchable.`);
  }
  chmodSync(envPath, 0o600);
}

function writeClientTokens(bundleDir: string, env: Pick<InstallEnv, "DATACORE_CLAUDE_DESKTOP_AGENT_ID" | "DATACORE_CLAUDE_CODE_AGENT_ID">, tokens: Pick<InstallTokens, "claudeDesktop" | "claudeCode">): void {
  const path = buildBundlePath(bundleDir, CLIENT_TOKENS_ENV_RELATIVE);
  writeFileSync(path, [
    `CLAUDE_DESKTOP_AGENT_ID=${env.DATACORE_CLAUDE_DESKTOP_AGENT_ID}`,
    `CLAUDE_DESKTOP_TOKEN=${tokens.claudeDesktop}`,
    `CLAUDE_CODE_AGENT_ID=${env.DATACORE_CLAUDE_CODE_AGENT_ID}`,
    `CLAUDE_CODE_TOKEN=${tokens.claudeCode}`,
    "",
  ].join("\n"), "utf8");
  chmodSync(path, 0o600);
}

export function readyMessage(env: InstallEnv): string {
  return `Datacore Local Edition is ready.

Runtime:
  ${buildLocalHttpBaseUrl(env.DATACORE_HTTP_PORT)}

Coordinator:
  ${buildLocalReadyUrl(env.COORDINATOR_HTTP_PORT)}

Gateway:
  ${buildLocalReadyUrl(env.GATEWAY_HTTP_PORT)}

Local data:
  ${env.DATACORE_HOME}

Next:
  ./connect-claude-code.sh
  ./write-claude-desktop-config.sh
`;
}

/**
 * Canonicalize a path through any symlinks. Returns the input unchanged
 * if realpathSync throws (e.g. path doesn't exist on disk yet).
 */
function safeRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Locate a prior-install .env that this upgrade install should inherit
 * operator state from. Returns undefined when this is a clean first
 * install (no prior state anywhere).
 *
 * Priority:
 *   1. Sibling versioned bundle dirs under the SAME parent directory as
 *      the current bundleDir (e.g. ~/Applications/datacore-local/
 *      datacore-local-edition-0.1.X/.env). Most-recently-modified wins.
 *   2. Compose-workspace .env from prior installs that used the
 *      docker-compose-via-image fallback path (composeCommand mirrors
 *      bundle .env into the workspace dir).
 *
 * Both sources are checked in order; the first existing path is returned.
 * The caller is responsible for validating the file's contents via
 * inheritOperatorState (which no-ops on empty/placeholder values).
 *
 * Symlink handling: when operators invoke install via a `current`
 * symlink (typical: `bash current/install-datacore-local.sh`), bundleDir
 * is the symlink path but the readdirSync scan returns the physical
 * sibling names. Both sides are realpath-resolved before comparing so
 * the bundle being installed is correctly excluded from "prior install"
 * candidates regardless of which name the operator invoked it under.
 */
export function findPriorInstallEnv(
  bundleDir: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const canonicalBundleDir = safeRealpath(bundleDir);
  const parent = dirname(canonicalBundleDir);
  try {
    const candidates: Array<{ path: string; mtime: number }> = [];
    for (const entry of readdirSync(parent)) {
      if (!entry.startsWith("datacore-local-edition-")) continue;
      const candidateDir = join(parent, entry);
      if (safeRealpath(candidateDir) === canonicalBundleDir) continue;
      const candidateEnv = join(candidateDir, ".env");
      if (!existsSync(candidateEnv)) continue;
      candidates.push({ path: candidateEnv, mtime: statSync(candidateEnv).mtimeMs });
    }
    candidates.sort((a, b) => b.mtime - a.mtime);
    if (candidates.length > 0) return candidates[0]!.path;
  } catch {
    // Parent dir unreadable; fall through to compose-workspace fallback.
  }
  const workspaceEnv = join(composeWorkspacePath(env), ".env");
  if (existsSync(workspaceEnv)) return workspaceEnv;
  return undefined;
}


export async function installLocalEdition(
  paths: InstallPaths,
  runner: CommandRunner = defaultRunner,
  deps: InstallLocalEditionDeps = {},
  options: InstallLocalEditionOptions = {},
): Promise<void> {
  const { bundleDir } = paths;
  if (options.upgrade) {
    console.log("[install] --upgrade: preserving DATACORE_HOME data, JSONL, orchestrator state, and client tokens");
  }
  const startHost = deps.startHostWorkerBridge ?? ((dir, commandRunner) => startHostWorkerBridge(dir, { runner: commandRunner }));
  const writeConfig = deps.writeClaudeDesktopConfig ?? ((dir) => {
    writeLocalClaudeDesktopConfig(dir, process.env);
  });
  for (const command of ["docker", "curl", "openssl", "bun"]) requireCommand(command, runner);

  const bundleEnvPath = join(bundleDir, ".env");
  // Upgrade context for operator-state files and values.
  let priorInstallDir: string | undefined;
  const bundleEnvJustCreated = !existsSync(bundleEnvPath);
  if (bundleEnvJustCreated) {
    copyFileSync(join(bundleDir, ".env.example"), bundleEnvPath);
    // Upgrade-install path: if a prior install left state in a sibling
    // bundle dir or the compose workspace, inherit operator-state fields
    // (tokens, passwords, agent IDs, ports) so the new container set can
    // authenticate against the existing postgres volume, worker registry,
    // and any clients still holding prior tokens.
    const priorEnvPath = findPriorInstallEnv(bundleDir);
    if (priorEnvPath !== undefined) {
      priorInstallDir = dirname(priorEnvPath);
      const result = inheritOperatorState(bundleEnvPath, priorEnvPath);
      if (result.inherited.length > 0) {
        console.log(`[install] Inherited ${result.inherited.length} operator-state field(s) from ${priorEnvPath}`);
      }
      // P1-7 follow-up: also inherit top-level operator-modified files
      // (currently just pricing-per-model.json) from the prior install
      // dir. inheritOperatorState only handles .env field merging;
      // pricing-per-model.json is a separate operator-owned file the
      // bundle doesn't ship as a default. Without this, every release
      // upgrade lands a new install dir without it and cost-middleware
      // fails to start when DATACORE_PRICING_TABLE_PATH points at
      // <install-dir>/pricing-per-model.json. Caught during the
      // 2026-06-09 0.1.60 deploy.
      // priorInstallDir already assigned above (hoisted for the Azure
      // inherit step later in the flow).
      const fileResult = inheritOperatorStateFiles(bundleDir, priorInstallDir);
      if (fileResult.inherited.length > 0) {
        console.log(`[install] Inherited operator-state file(s) from ${priorInstallDir}: ${fileResult.inherited.join(", ")}`);
      }
    }
  }
  ensureLocalEnv(bundleEnvPath, join(bundleDir, ".env.example"), paths.datacoreHomeDefault);
  if (options.upgrade && existsSync(bundleEnvPath)) {
    const priorEnvPath = findPriorInstallEnv(bundleDir);
    if (priorEnvPath !== undefined && priorEnvPath !== bundleEnvPath) {
      const result = inheritOperatorState(bundleEnvPath, priorEnvPath);
      if (result.inherited.length > 0) {
        console.log(`[install] --upgrade inherited ${result.inherited.length} operator-state field(s) from ${priorEnvPath}`);
      }
    }
  }
  // Audit T2 (04-security-posture): .env carries four secrets and must
  // not be group/world readable. client-tokens.env already gets 600;
  // apply the same hygiene to the bundle .env on every install.
  chmodSync(bundleEnvPath, 0o600);
  const env = readInstallEnv(bundleDir);
  // Migrate any stale URL-shape codex MCP configs (home-level + all
  // registered project workspaces) to the current stdio command shape.
  // This is run on every install so an operator who hasn't re-run
  // connect-claude-code.sh on a workspace still gets corrected — the
  // alternative is silently broken codex dispatches.
  const codexMigrations = migrateAllCodexConfigs(bundleDir);
  for (const result of codexMigrations) {
    if (result.migrated) {
      console.log(`[install] Migrated stale codex MCP entry: ${result.path} (agent=${result.agentId}, tool-bundle=${result.toolBundle}, backup=${result.backupPath})`);
    } else if (result.reason && result.reason !== "file does not exist" && result.reason !== "no stale [mcp_servers.datacore] url= entry") {
      console.warn(`[install] Codex MCP migration skipped for ${result.path}: ${result.reason}`);
    }
  }


  mkdirSync(join(env.DATACORE_HOME, "runtime"), { recursive: true });
  mkdirSync(join(env.DATACORE_HOME, "postgres"), { recursive: true });
  mkdirSync(join(bundleDir, "generated"), { recursive: true });
  for (const [source, target] of [
      ["coordinator.env.example", COORDINATOR_ENV_RELATIVE],
      ["gateway.env.example", GATEWAY_ENV_RELATIVE],
      ["azure-cli.env.example", AZURE_CLI_ENV_RELATIVE],
    ] as const) {
    if (!existsSync(join(bundleDir, target))) copyFileSync(join(bundleDir, source), join(bundleDir, target));
  }

  // Official CLI workers use their native provider logins by default. The
  // optional Local Edition LiteLLM profile remains available to operators who
  // explicitly enable it, and only those installs require Azure credentials.
  const bundleEnvValues = parseEnvFile(join(bundleDir, ".env"));
  const litellmEnabled = env.DATACORE_LOCAL_ENABLE_LITELLM === "1";
  await ensureAzureCliEnv(
    buildBundlePath(bundleDir, AZURE_CLI_ENV_RELATIVE),
    { ...bundleEnvValues, ...process.env },
    { required: litellmEnabled },
  );
  if (litellmEnabled) {
    writeLitellmConfig(join(bundleDir, "generated/litellm-config.yaml"));
    writeLitellmEnv(
      join(bundleDir, "generated/litellm.env"),
      buildBundlePath(bundleDir, AZURE_CLI_ENV_RELATIVE),
      bundleEnvPath,
    );
  }

  // Verification-gap fix roadmap step 5b — install pre-flight.
  // Run static config validation BEFORE any docker operation. If
  // any check FAILs, abort the install with no destructive side
  // effects (no images loaded, no containers recreated, no token
  // mint, no bridge restart). This closes the install boundary at
  // the FRONT (pre-docker), pairing with the doctor gate from step
  // 5a at the BACK (post-install). Between them is the irreducible
  // compose-up window, which true transactional staging (still
  // upcoming) would address.
  //
  // The escape hatch DATACORE_LOCAL_EDITION_SKIP_INSTALL_PREFLIGHT=1
  // mirrors the doctor gate's bypass for symmetry; the skip path
  // logs a warning so the bypass is visible in transcripts.
  if (process.env.DATACORE_LOCAL_EDITION_SKIP_INSTALL_PREFLIGHT === "1") {
    console.warn("[install] pre-flight skipped (DATACORE_LOCAL_EDITION_SKIP_INSTALL_PREFLIGHT=1)");
  } else {
    const preflightReport = runInstallPreflight(bundleDir);
    const { text: preflightText, exitCode: preflightExit } = formatPreflightReport(preflightReport);
    process.stdout.write(preflightText);
    if (preflightExit !== 0) {
      throw new Error(
        `Install pre-flight failed: ${preflightReport.fail} check(s) reported failures. `
        + "No docker operation has been performed; the previous deployed bundle is unchanged. "
        + "Inspect the failures above and remediate, or re-run with "
        + "DATACORE_LOCAL_EDITION_SKIP_INSTALL_PREFLIGHT=1 to bypass (not recommended).",
      );
    }
  }

  for (const entry of readdirSync(join(bundleDir, "images")).sort()) {
    if (entry.endsWith(".tar")) run("docker", ["load", "-i", join(bundleDir, "images", entry)], runner);
  }
  if (litellmEnabled) {
    const litellmImage = parseEnvFile(bundleEnvPath).DATACORE_LITELLM_IMAGE?.trim();
    if (!litellmImage) throw new Error("Missing DATACORE_LITELLM_IMAGE in bundle .env.");
    run("docker", ["pull", litellmImage], runner);
  }

  // --pull never: the bundle ships images as tarballs loaded above. We do
  // not want compose falling back to a registry pull, which on some compose v2
  // state has surfaced a phantom image reference (e.g. datacore-runtime-local:platform,
  // wrong word order + bogus tag) that 404s and fails the install. Use only
  // what was loaded; if a tarball is missing, fail loudly here instead.
  compose(bundleDir, ["-f", "docker-compose.yml", "up", "-d", "--pull", "never", "postgres", "runtime"], runner);
  waitForHttp(buildLocalReadyUrl(env.DATACORE_HTTP_PORT), "Runtime readiness", runner);

  // Minting fresh client tokens invalidates every client already connected with
  // the old ones. A long-lived MCP session (Claude Desktop's mcp-remote proxy,
  // Claude Code's stored header) keeps presenting the previous token and starts
  // getting 401s that surface to the operator as opaque tool failures, not as an
  // auth problem. On 2026-08-28 that cost a live session twenty minutes of
  // misdiagnosis: twelve 401s over thirteen minutes were read as a bug in the
  // tool being called.
  //
  // Reuse is the normal upgrade path -- shouldReuseExistingTokens holds whenever
  // generated/ survived. It does NOT hold when the install directory was wiped
  // before copying a new bundle over it, which is exactly when an operator least
  // expects a rotation. Say so loudly rather than rotating in silence.
  const reusingTokens = shouldReuseExistingTokens(bundleDir);
  if (!reusingTokens && priorInstallDir !== undefined) {
    console.warn(
      "[install] WARNING: minting NEW client tokens because generated/client-tokens.env, "
      + "coordinator.env or gateway.env is missing from this bundle, even though a prior install "
      + `was found at ${priorInstallDir}. Every currently-connected client will start receiving 401 `
      + "Unauthorized until it is reconnected. To upgrade without rotating tokens, run "
      + "./update-datacore-local.sh, which preserves generated/ across bundles.",
    );
  }
  const tokens = reusingTokens ? reuseTokens(bundleDir) : createNewTokens(bundleDir, env, runner);

  writeAzureWorkerRegistry(buildBundlePath(bundleDir, AZURE_WORKER_REGISTRY_RELATIVE), buildBundlePath(bundleDir, AZURE_CLI_ENV_RELATIVE));
  upsertLifecycleOperatorWorker(
    buildBundlePath(bundleDir, AZURE_WORKER_REGISTRY_RELATIVE),
    env.DATACORE_CLAUDE_CODE_AGENT_ID,
    tokens.claudeCode,
  );
  for (const agentId of missingWorkerTokenAgentIds(buildBundlePath(bundleDir, AZURE_WORKER_REGISTRY_RELATIVE))) {
    const token = createToken(bundleDir, agentId, AGENT_TOKEN_SCOPES, runner);
    setWorkerToken(buildBundlePath(bundleDir, AZURE_WORKER_REGISTRY_RELATIVE), agentId, token);
  }

  copyPrivateFile(buildBundlePath(bundleDir, AZURE_WORKER_REGISTRY_RELATIVE), buildRegistryPath(env.DATACORE_HOME));
  ensureWorkerPresence(buildPresencePath(env.DATACORE_HOME));

  renderCoordinatorEnv(
    join(bundleDir, "coordinator.env.example"),
    buildBundlePath(bundleDir, COORDINATOR_ENV_RELATIVE),
    env.DATACORE_HTTP_PORT,
    env.COORDINATOR_HTTP_PORT,
    tokens.coordinator,
    tokens.worker,
    env.DATACORE_WORKER_BRIDGE_PORT,
    env.DATACORE_WORKER_BRIDGE_TOKEN,
    env.DATACORE_COORDINATOR_AGENT_ID,
    // Mirror the bundle .env's project→workspace map into the coordinator
    // container's env so its dispatch preflight sees the same mapping as
    // the bridge process. Empty value is accepted (operator has not yet
    // chosen workspaces); both runtime-side consumers surface the
    // actionable error if dispatch is attempted into an unmapped project.
    env.DATACORE_WORKER_PROJECT_WORKSPACES,
  );
  renderGatewayEnv(
    join(bundleDir, "gateway.env.example"),
    buildBundlePath(bundleDir, GATEWAY_ENV_RELATIVE),
    env.DATACORE_HTTP_PORT,
    env.GATEWAY_HTTP_PORT,
    env.PROVIDER_STUB_PORT,
    tokens.gateway,
    env.PROVIDER_STUB_API_KEY,
    env.DATACORE_GATEWAY_AGENT_ID,
    env.DATACORE_GATEWAY_CALLER_AGENT_ID,
  );
  upsertEnvValue(join(bundleDir, ".env"), "GATEWAY_CALLER_TOKEN", tokens.caller);
  chmodSync(join(bundleDir, ".env"), 0o600);
  writeClientTokens(bundleDir, env, tokens);
  configureBridgeDispatch(bundleDir, env, runner);

  startHost(bundleDir, runner);
  // Keep Compose on the image set packaged with this bundle. LiteLLM is an
  // opt-in profile and is started only when explicitly enabled in .env.
  const litellmProfileArgs = litellmEnabled ? ["--profile", "litellm"] : [];
  const litellmServices = litellmEnabled ? ["litellm"] : [];
  compose(
    bundleDir,
    [...litellmProfileArgs, "-f", "docker-compose.yml", "up", "-d", "--pull", "never", "coordinator", "provider", "gateway", ...litellmServices],
    runner,
  );
  waitForHttp(buildLocalReadyUrl(env.COORDINATOR_HTTP_PORT), "Coordinator readiness", runner);
  waitForHttp(buildLocalReadyUrl(env.GATEWAY_HTTP_PORT), "Gateway readiness", runner);
  if (litellmEnabled) {
    const litellmPort = parseEnvFile(bundleEnvPath).DATACORE_LITELLM_PORT?.trim();
    if (!litellmPort) throw new Error("Missing DATACORE_LITELLM_PORT in bundle .env.");
    waitForHttp(`${buildLocalHttpBaseUrl(litellmPort)}/health/liveliness`, "LiteLLM readiness", runner);
  }
  writeConfig(bundleDir);
  // Bug #8 fix: if a compose-workspace dir exists from a prior
  // install or manual setup, mirror the just-written bundle state
  // into it so the workspace doesn't drift. Fresh installs on
  // modern systems leave no workspace dir behind (and this is a
  // no-op for them).
  const mirrorResult = mirrorBundleToComposeWorkspace(bundleDir);
  if (mirrorResult.mirrored) {
    console.log(`[install] Mirrored bundle state into compose-workspace at ${mirrorResult.workspaceDir}`);
  }

  // Verification-gap fix roadmap step 5 — post-install doctor gate +
  // last-known-good snapshot (step 5c). See doctor-gate.ts for the
  // gate contract and install-snapshot.ts for the snapshot contract.
  //
  // On gate pass: write the symlink-resolved bundleDir to
  //   .last-good-bundle under DATACORE_HOME so a future failed
  //   install can surface a concrete rollback hint.
  // On gate fail: read .last-good-bundle (set by the most recent
  //   successful install) and augment the gate's error message with
  //   the exact docker compose commands to roll back. Rollback
  //   itself remains operator-initiated by design — automated
  //   rollback could fail mid-flight and we prefer the operator
  //   decide, with full information, over a best-effort automatic
  //   action that might leave the system worse than the failure.
  try {
    await runDoctorGate(bundleDir);
    writeLastGoodBundle(env.DATACORE_HOME, bundleDir);
    // 0.1.44: promote the parent `current` symlink to this bundle so
    // ./current/<wrapper> in the documented quickstart resolves to
    // the freshly-installed source. Before this hook, install ran
    // successfully against the new bundle but left `current`
    // pointing at the previous version; operators got stale wrappers
    // unless they knew to invoke the versioned bundle path directly.
    const promotion = promoteCurrentSymlink(bundleDir);
    if (promotion.promoted) {
      console.log(
        promotion.previousTarget
          ? `[install] Promoted 'current' symlink: ${promotion.previousTarget} -> ${promotion.currentTarget}`
          : `[install] Created 'current' symlink -> ${promotion.currentTarget}`,
      );
    }
  } catch (error) {
    const previous = readLastGoodBundle(env.DATACORE_HOME);
    // Compare against the realpath-resolved bundleDir because
    // .last-good-bundle is always written symlink-resolved (see
    // install-snapshot.ts) and we don't want to surface a stale
    // hint when the operator is just re-running install on the
    // same bundle they're already running from.
    const resolvedBundle = safeRealpath(bundleDir);
    if (previous && previous !== resolvedBundle) {
      const composeProject = process.env.DATACORE_LOCAL_COMPOSE_PROJECT ?? "datacore-local";
      const baseMessage = errorMessage(error);
      const rollbackBlock = [
        "",
        "To roll back to the previous known-good bundle:",
        `  Previous bundle: ${previous}`,
        "  Commands:",
        `    cd ${previous}`,
        `    docker compose -p ${composeProject} down --remove-orphans`,
        `    docker compose -p ${composeProject} up -d`,
        `    ./doctor.sh`,
        "",
        "If the previous bundle is unavailable, remediate the failed checks above",
        "and re-run install on the current bundle.",
      ].join("\n");
      throw new Error(baseMessage + rollbackBlock);
    }
    throw error;
  }

  process.stdout.write(readyMessage(env));
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  let options: InstallLocalEditionOptions;
  try {
    options = parseInstallArgv(argv);
  } catch (error) {
    console.error(errorMessage(error));
    console.error("Usage: install-datacore-local.ts [--upgrade]");
    return 2;
  }
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    await installLocalEdition(
      {
        bundleDir,
        datacoreHomeDefault: buildDefaultLocalHome(process.env.HOME || "."),
      },
      defaultRunner,
      {},
      options,
    );
    return 0;
  } catch (error) {
    // Always log the stack alongside the message so operators don't have
    // to write a debug wrapper that bypasses main() to find out which
    // line threw. The message alone is often unhelpful (e.g. "JSON Parse
    // error: Unexpected EOF" doesn't tell you which JSON file).
    if (error instanceof Error) {
      console.error(error.message);
      if (error.stack) console.error(error.stack);
    } else {
      console.error(String(error));
    }
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
