// Resolve Local Edition Compose calls and provide the generated bundle environment.
import { cpSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { parseEnvFile, stripSurroundingShellQuotes } from "@datacore/workspace-tooling/env-file";

import { buildDefaultComposeCacheRoot, DEFAULT_LOCAL_COMPOSE_PROJECT } from "./local-compose";
import { defaultRunner, runCommand, type CommandRunner } from "./local-process";

const COMPOSE_IMAGE = "docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48";

export interface ComposeCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
}

function composeProjectName(env = process.env): string {
  return env.DATACORE_LOCAL_COMPOSE_PROJECT || DEFAULT_LOCAL_COMPOSE_PROJECT;
}

function composeWorkspaceDir(projectName: string, env = process.env): string {
  const root = env.DATACORE_LOCAL_COMPOSE_CACHE_ROOT || buildDefaultComposeCacheRoot(env.HOME || ".");
  return join(root, projectName);
}

export function composeWorkspacePath(env = process.env): string {
  return composeWorkspaceDir(composeProjectName(env), env);
}

export function composeCommand(
  bundleDir: string,
  args: readonly string[],
  runner: CommandRunner = defaultRunner,
  env = process.env,
): ComposeCommand {
  const projectName = composeProjectName(env);
  if (runner("docker", ["compose", "version"], { capture: true }).status === 0) {
    return { command: "docker", args: ["compose", "-p", projectName, ...args], cwd: bundleDir };
  }
  if (runner("sh", ["-lc", "command -v docker-compose >/dev/null 2>&1"], { capture: true }).status === 0) {
    return { command: "docker-compose", args: ["-p", projectName, ...args], cwd: bundleDir };
  }

  const workspaceDir = composeWorkspaceDir(projectName, env);
  mkdirSync(join(workspaceDir, "generated"), { recursive: true });
  copyFileSync(join(bundleDir, "docker-compose.yml"), join(workspaceDir, "docker-compose.yml"));
  if (existsSync(join(bundleDir, ".env"))) copyFileSync(join(bundleDir, ".env"), join(workspaceDir, ".env"));
  else rmSync(join(workspaceDir, ".env"), { force: true });
  if (existsSync(join(bundleDir, "generated"))) {
    for (const entry of readdirSync(join(bundleDir, "generated"))) {
      cpSync(join(bundleDir, "generated", entry), join(workspaceDir, "generated", entry), { recursive: true });
    }
  }

  for (const [source, target] of [
    ["coordinator.env.example", "coordinator.env"],
    ["gateway.env.example", "gateway.env"],
  ] as const) {
    const mirroredTarget = join(workspaceDir, "generated", target);
    if (!existsSync(mirroredTarget) && existsSync(join(bundleDir, source))) {
      copyFileSync(join(bundleDir, source), mirroredTarget);
    }
  }

  return {
    command: "docker",
    args: [
      "run",
      "--rm",
      "--entrypoint",
      "/docker-compose",
      "-v",
      "/var/run/docker.sock:/var/run/docker.sock",
      "-v",
      `${workspaceDir}:/workspace`,
      "-w",
      "/workspace",
      COMPOSE_IMAGE,
      "-p",
      projectName,
      ...args,
    ],
  };
}

export function composeEnv(bundleDir: string): NodeJS.ProcessEnv {
  // Bun may have loaded an earlier .env snapshot before install rewrote it.
  // For install compose calls the generated bundle values must win so Postgres
  // and Runtime initialize with the same credentials.
  const overlay: Record<string, string> = {};
  const envPath = join(bundleDir, ".env");
  if (existsSync(envPath)) {
    for (const [key, value] of Object.entries(parseEnvFile(envPath))) {
      overlay[key] = stripSurroundingShellQuotes(value);
    }
  }
  return { ...process.env, ...overlay };
}

export function mirrorBundleToComposeWorkspace(
  bundleDir: string,
  env: NodeJS.ProcessEnv = process.env,
): { readonly mirrored: boolean; readonly workspaceDir: string } {
  const workspaceDir = composeWorkspacePath(env);
  if (!existsSync(workspaceDir)) return { mirrored: false, workspaceDir };

  if (existsSync(join(bundleDir, "docker-compose.yml"))) {
    copyFileSync(join(bundleDir, "docker-compose.yml"), join(workspaceDir, "docker-compose.yml"));
  }
  if (existsSync(join(bundleDir, ".env"))) {
    copyFileSync(join(bundleDir, ".env"), join(workspaceDir, ".env"));
  }
  const bundleGenerated = join(bundleDir, "generated");
  if (existsSync(bundleGenerated)) {
    const workspaceGenerated = join(workspaceDir, "generated");
    mkdirSync(workspaceGenerated, { recursive: true });
    for (const entry of readdirSync(bundleGenerated)) {
      cpSync(join(bundleGenerated, entry), join(workspaceGenerated, entry), { recursive: true });
    }
  }
  return { mirrored: true, workspaceDir };
}

export function runCompose(
  bundleDir: string,
  args: readonly string[],
  runner: CommandRunner,
): void {
  const command = composeCommand(bundleDir, args, runner);
  runCommand(command.command, command.args, runner, command.cwd);
}
