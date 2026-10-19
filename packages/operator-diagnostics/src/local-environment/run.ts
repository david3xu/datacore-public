import { existsSync, mkdirSync, copyFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { extractStringField } from "../json.ts";
import { BOOTSTRAP_AGENT_DEFINITIONS, BOOTSTRAP_DEFAULT_REVIEWER_AGENT_ID } from "./constants";
import { requireEnvValue } from "../env.ts";
import { prepareRootEnvFile } from "./root-env";
import { setEnvValue } from "./env-setter";
import { writeCoordinatorEnv, writeGatewayEnv } from "./service-env";
import { readWorkerRegistryProfile, writeWorkerFiles } from "./workers";
import { loadBootstrapEnvFile, resolveBootstrapUrls, resolveRuntimeSourceDir } from "./bootstrap-config";
import { buildDockerComposeArgs, dockerComposePluginAvailable } from "../docker-compose.ts";
import { waitForEndpointOk } from "../http/probes.ts";
import { runtimeAgentTokenCommandArgs } from "../runtime-agent-token-commands.ts";

function readRequiredEnv(
  env: NodeJS.ProcessEnv,
  key: string,
  message = `${key} is required; provide it from the operator/door-keeper boundary.`,
): string {
  return requireEnvValue(
    key,
    env,
    message,
  );
}

interface BootstrapCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
}

interface BootstrapPlatformOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly rootDir?: string;
}

function defaultCommandExists(command: string): boolean {
  return Bun.which(command) !== null;
}

function defaultRun(args: readonly string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; ignoreFailure?: boolean; captureStdout?: boolean } = {}): BootstrapCommandResult {
  const proc = Bun.spawnSync([...args], {
    cwd: options.cwd,
    env: options.env,
    stdin: "inherit",
    stderr: "inherit",
    stdout: options.captureStdout ? "pipe" : "inherit",
  });
  const stdout = options.captureStdout ? new TextDecoder().decode(proc.stdout) : "";
  if (proc.exitCode !== 0 && !options.ignoreFailure) {
    throw new Error(`Command failed (${proc.exitCode}): ${args.join(" ")}`);
  }
  return { exitCode: proc.exitCode, stdout };
}

async function defaultWaitForHttp(url: string, label: string): Promise<void> {
  try {
    await waitForEndpointOk(url, { attempts: 60, intervalMs: 2000 });
  } catch (error) {
    const detail = errorMessage(error);
    throw new Error(`${label} failed: ${detail}`);
  }
}

function requireCommands(commands: readonly string[], commandExists: (command: string) => boolean): void {
  for (const command of commands) {
    if (!commandExists(command)) throw new Error(`Required command not found: ${command}`);
  }
}

function createAgentToken(agentId: string, scopes: string, compose: (args: readonly string[], ignoreFailure?: boolean) => BootstrapCommandResult): string {
  const composePrefix = ["-f", "docker-compose.yml", "exec", "-T", "runtime", "/app/datacore"];
  compose([...composePrefix, ...runtimeAgentTokenCommandArgs({ kind: "revoke", agentId })], true);
  const result = compose([...composePrefix, ...runtimeAgentTokenCommandArgs({ kind: "create", agentId, scopes })]);
  const payload = JSON.parse(result.stdout);
  try {
    return extractStringField(payload, "token");
  } catch {
    throw new Error(`Missing token for agent: ${agentId}`);
  }
}

export async function runBootstrapPlatform(options: BootstrapPlatformOptions = {}): Promise<number> {
  const rootDir = resolve(options.rootDir ?? process.env.DATACORE_PLATFORM_ROOT ?? process.cwd());
  const baseEnv = options.env ?? process.env;
  const envPath = join(rootDir, ".env");
  const envTemplatePath = join(rootDir, ".env.example");
  const coordinatorEnvPath = join(rootDir, "deploy/compose/coordinator.env");
  const coordinatorEnvTemplatePath = join(rootDir, "deploy/compose/coordinator.env.example");
  const gatewayEnvPath = join(rootDir, "deploy/compose/gateway.env");
  const gatewayEnvTemplatePath = join(rootDir, "deploy/compose/gateway.env.example");
  const runtimeDataDir = join(rootDir, "deploy/compose/runtime-data");
  const hostWorkerBridgeStartScript = join(rootDir, "deploy/host-worker-bridge/bin/start.sh");
  const composeProjectName = readRequiredEnv(baseEnv, "DATACORE_PLATFORM_COMPOSE_PROJECT");

  try {
    requireCommands(["docker", "bun"], defaultCommandExists);
    if (!existsSync(envPath)) copyFileSync(envTemplatePath, envPath);
    prepareRootEnvFile({ envPath });
    const env = loadBootstrapEnvFile(envPath, baseEnv);
    const coordinatorProjectScope = readRequiredEnv(
      env,
      "DATACORE_COORDINATOR_PROJECT_SCOPE",
      "DATACORE_COORDINATOR_PROJECT_SCOPE is required; choose an explicit Coordinator list/poll scope outside repository defaults.",
    );
    const coordinatorAgentId = readRequiredEnv(env, "DATACORE_COORDINATOR_AGENT_ID");
    const workerAgentId = readRequiredEnv(env, "DATACORE_BOOTSTRAP_WORKER_AGENT_ID");
    const reviewerAgentId = env.DATACORE_BOOTSTRAP_REVIEWER_AGENT_ID?.trim() || BOOTSTRAP_DEFAULT_REVIEWER_AGENT_ID;
    const gatewayAgentId = readRequiredEnv(env, "DATACORE_GATEWAY_AGENT_ID");
    const gatewayCallerAgentId = readRequiredEnv(env, "DATACORE_GATEWAY_CALLER_AGENT_ID");
    const executorConfigPath = readRequiredEnv(baseEnv, "DATACORE_BOOTSTRAP_EXECUTOR_CONFIG_PATH");
    const urls = resolveBootstrapUrls(env);
    const dockerComposeAvailable = dockerComposePluginAvailable(
      rootDir,
      (command, cwd) => defaultRun(command, { cwd, env, ignoreFailure: true }).exitCode,
    );
    const compose = (args: readonly string[], ignoreFailure = false) =>
      defaultRun(buildDockerComposeArgs(rootDir, composeProjectName, defaultCommandExists, dockerComposeAvailable, args), {
        cwd: rootDir,
        env,
        ignoreFailure,
        captureStdout: args.includes("agent-create"),
      });

    mkdirSync(runtimeDataDir, { recursive: true });
    writeWorkerFiles(
      join(runtimeDataDir, "worker-registry.json"),
      join(runtimeDataDir, "worker-presence.json"),
      readWorkerRegistryProfile(baseEnv.DATACORE_BOOTSTRAP_WORKER_REGISTRY_PROFILE),
    );

    const runtimeSourceDir = resolveRuntimeSourceDir(rootDir, env.DATACORE_RUNTIME_SOURCE_DIR);
    if (!env.DATACORE_RUNTIME_IMAGE) {
      if (!existsSync(runtimeSourceDir)) throw new Error(`Runtime source directory not found: ${runtimeSourceDir}`);
      const runtimeImage = "datacore-runtime-local:platform";
      const dockerBuildArgs = runtimeSourceDir === join(rootDir, "services/runtime")
        ? ["docker", "build", "--no-cache", "-f", join(rootDir, "services/runtime/Dockerfile"), "-t", runtimeImage, rootDir]
        : ["docker", "build", "--no-cache", "-t", runtimeImage, runtimeSourceDir];
      defaultRun(dockerBuildArgs, { cwd: rootDir, env });
      setEnvValue(envPath, "DATACORE_RUNTIME_IMAGE", runtimeImage);
      env.DATACORE_RUNTIME_IMAGE = runtimeImage;
    }

    compose(["-f", "docker-compose.yml", "up", "-d", "postgres", "runtime"]);
    await defaultWaitForHttp(urls.runtimeReadyUrl, "Runtime readiness");

    const coordinatorToken = createAgentToken(
      coordinatorAgentId,
      BOOTSTRAP_AGENT_DEFINITIONS.coordinator.scopes,
      compose,
    );
    const workerToken = createAgentToken(
      workerAgentId,
      BOOTSTRAP_AGENT_DEFINITIONS.worker.scopes,
      compose,
    );
    const reviewerToken = createAgentToken(
      reviewerAgentId,
      BOOTSTRAP_AGENT_DEFINITIONS.reviewer.scopes,
      compose,
    );
    const gatewayToken = createAgentToken(
      gatewayAgentId,
      BOOTSTRAP_AGENT_DEFINITIONS.gateway.scopes,
      compose,
    );
    const callerToken = createAgentToken(
      gatewayCallerAgentId,
      BOOTSTRAP_AGENT_DEFINITIONS.caller.scopes,
      compose,
    );

    writeCoordinatorEnv({
      templatePath: coordinatorEnvTemplatePath,
      outputPath: coordinatorEnvPath,
      runtimePort: env.DATACORE_HTTP_PORT ?? "",
      coordinatorPort: env.COORDINATOR_HTTP_PORT ?? "",
      coordinatorAgentId,
      coordinatorToken,
      workerToken,
      reviewerToken,
      workerBridgePort: env.DATACORE_WORKER_BRIDGE_PORT ?? "",
      workerBridgeToken: env.DATACORE_WORKER_BRIDGE_TOKEN ?? "",
      projectScope: coordinatorProjectScope,
      executorConfigPath,
      reviewAutoDispatcherEnabled: env.DATACORE_BOOTSTRAP_REVIEW_AUTO_DISPATCHER_ENABLED === "true",
      escalationWatchdogEnabled: env.DATACORE_BOOTSTRAP_COORDINATION_ESCALATION_WATCHDOG_ENABLED === "true",
      recoveryWatchdogEnabled: env.DATACORE_BOOTSTRAP_COORDINATION_RECOVERY_WATCHDOG_ENABLED === "true",
      workerSessionWatchdogEnabled: env.DATACORE_BOOTSTRAP_WORKER_SESSION_WATCHDOG_ENABLED === "true",
    });
    writeGatewayEnv({
      templatePath: gatewayEnvTemplatePath,
      outputPath: gatewayEnvPath,
      runtimePort: env.DATACORE_HTTP_PORT ?? "",
      gatewayPort: env.GATEWAY_HTTP_PORT ?? "",
      providerPort: env.PROVIDER_STUB_PORT ?? "",
      gatewayAgentId,
      gatewayCallerAgentId,
      gatewayToken,
      providerKey: env.PROVIDER_STUB_API_KEY ?? "",
    });
    setEnvValue(envPath, "GATEWAY_CALLER_TOKEN", callerToken);

    defaultRun(["bash", hostWorkerBridgeStartScript], { cwd: rootDir, env: { ...env, DATACORE_PLATFORM_ENV_FILE: envPath } });
    compose(["-f", "docker-compose.yml", "--profile", "coordinator", "--profile", "gateway", "up", "-d", "--build", "coordinator", "provider", "gateway"]);
    await defaultWaitForHttp(urls.coordinatorReadyUrl, "Coordinator readiness");
    await defaultWaitForHttp(urls.gatewayReadyUrl, "Gateway readiness");

    console.log(`Full-platform Coordinator scope ${coordinatorProjectScope} stack is ready.

Runtime:
  ${urls.runtimeBaseUrl}

Coordinator:
  ${urls.coordinatorReadyUrl}

Gateway:
  ${urls.gatewayReadyUrl}

Generated files:
  ${envPath}
  ${coordinatorEnvPath}
  ${gatewayEnvPath}`);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

export async function bootstrapPlatformRunMain(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log("Usage: bash scripts/bootstrap-platform.sh");
    return 0;
  }
  if (argv.length > 0) {
    console.error(`Unexpected argument: ${argv[0]}`);
    return 1;
  }
  return await runBootstrapPlatform();
}
