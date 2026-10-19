#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { installLocalEdition } from "./install-datacore-local";
import { inheritOperatorState } from "./install-env-config";
import { migrateAllCodexConfigs } from "./migrate-codex-mcp-shape";
import { buildDefaultLocalHome } from "./local-compose";
import { defaultRunner, type CommandRunner } from "./local-process";

const PRESERVED_GENERATED_FILES = [
  "coordinator.env",
  "gateway.env",
  "client-tokens.env",
  "claude-desktop.mcp.json",
  "azure-cli.env",
] as const;

interface UpdateLocalEditionDeps {
  readonly installLocalEdition?: (bundleDir: string, runner: CommandRunner) => Promise<void>;
}

function clientConfigBackupRoot(bundleDir: string): string {
  return join(bundleDir, "generated", "client-config-backups", new Date().toISOString().replace(/[:.]/g, "-"));
}

function backupClientConfig(path: string, backupRoot: string): void {
  if (!existsSync(path)) return;
  mkdirSync(backupRoot, { recursive: true });
  copyFileSync(path, join(backupRoot, path.split("/").filter(Boolean).join("__")));
}

function mergeProjectConfig(previous: unknown, current: unknown): Record<string, unknown> {
  const previousProject = isJsonObject(previous)
    ? { ...previous }
    : {};
  const currentProject = isJsonObject(current)
    ? { ...current }
    : {};
  const previousServers = isJsonObject(previousProject.mcpServers)
    ? previousProject.mcpServers
    : {};
  const currentServers = isJsonObject(currentProject.mcpServers)
    ? currentProject.mcpServers
    : {};

  return {
    ...previousProject,
    ...currentProject,
    mcpServers: {
      ...previousServers,
      ...currentServers,
    },
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isLocalEditionProjectPath(path: string, bundleDir: string, previousDir: string): boolean {
  const installRoot = dirname(bundleDir);
  return path === previousDir || path.startsWith(`${installRoot}/datacore-local-edition-`);
}

function migrateClaudeProjectLabels(configPath: string, bundleDir: string, previousDir: string, backupRoot: string): boolean {
  if (!existsSync(configPath)) return false;
  const payload = JSON.parse(readFileSync(configPath, "utf8")) as Record<string, unknown>;
  const projects = isJsonObject(payload.projects)
    ? { ...payload.projects }
    : undefined;
  if (!projects) return false;

  let changed = false;
  let targetProject = projects[bundleDir];
  for (const projectPath of Object.keys(projects)) {
    if (projectPath === bundleDir || !isLocalEditionProjectPath(projectPath, bundleDir, previousDir)) continue;
    targetProject = mergeProjectConfig(projects[projectPath], targetProject);
    delete projects[projectPath];
    changed = true;
  }

  if (!changed) return false;
  projects[bundleDir] = targetProject ?? {};
  payload.projects = projects;
  backupClientConfig(configPath, backupRoot);
  copyFileSync(configPath, join(backupRoot, "claude.json.before-local-edition-label-migration"));
  writeFileSync(configPath, `${prettyJson(payload)}\n`, "utf8");
  return true;
}

function migrateCodexProjectLabels(configPath: string, bundleDir: string, previousDir: string, backupRoot: string): boolean {
  if (!existsSync(configPath)) return false;
  const content = readFileSync(configPath, "utf8");
  const installRoot = dirname(bundleDir);
  const localEditionPathPattern = new RegExp(
    `${escapeRegExp(installRoot)}/datacore-local-edition-[^"\\]\\s]+`,
    "g",
  );
  const migrated = content.replaceAll(previousDir, bundleDir).replace(localEditionPathPattern, bundleDir);
  if (migrated === content) return false;
  backupClientConfig(configPath, backupRoot);
  copyFileSync(configPath, join(backupRoot, "codex-config.toml.before-local-edition-label-migration"));
  writeFileSync(configPath, migrated, "utf8");
  return true;
}

function migrateLocalEditionClientProjectLabels(bundleDir: string, previousDir: string, env = process.env): void {
  const home = env.HOME;
  if (!home) return;
  const backupRoot = clientConfigBackupRoot(bundleDir);
  migrateClaudeProjectLabels(join(home, ".claude.json"), bundleDir, previousDir, backupRoot);
  migrateCodexProjectLabels(join(home, ".codex", "config.toml"), bundleDir, previousDir, backupRoot);
}

export async function updateLocalEdition(
  bundleDir: string,
  previousDir: string,
  runner: CommandRunner = defaultRunner,
  deps: UpdateLocalEditionDeps = {},
): Promise<void> {
  const install = deps.installLocalEdition ?? ((dir, commandRunner) => installLocalEdition({
    bundleDir: dir,
    datacoreHomeDefault: buildDefaultLocalHome(process.env.HOME || "."),
  }, commandRunner));
  if (!existsSync(previousDir) || !statSync(previousDir).isDirectory()) {
    throw new Error(`Previous Local Edition directory not found: ${previousDir}`);
  }
  if (!existsSync(join(previousDir, ".env"))) throw new Error(`Previous Local Edition .env not found: ${join(previousDir, ".env")}`);

  // Upgrade .env merge (B7): start the new bundle's .env from THIS version's
  // template so keys introduced since the previous version (new .env.example
  // entries) are present, then inherit the operator's real values (ports,
  // tokens, passwords, agent IDs, preferences) from the previous install.
  // A wholesale copy of the previous .env — the prior behavior — silently
  // dropped new template keys: the copied file makes installLocalEdition treat
  // the bundle .env as pre-existing and skip its template-fill, so a key added
  // to .env.example in the new version never reached the upgraded install.
  // inheritOperatorState preserves operator secrets (so the existing Postgres
  // volume + bridge token + client tokens still match) while leaving
  // bundle-owned (images/version) and derived (DATABASE_URL) keys to be set
  // from the new bundle by ensureLocalEnv during install.
  copyFileSync(join(bundleDir, ".env.example"), join(bundleDir, ".env"));
  inheritOperatorState(join(bundleDir, ".env"), join(previousDir, ".env"));
  mkdirSync(join(bundleDir, "generated"), { recursive: true });

  for (const file of PRESERVED_GENERATED_FILES) {
    const sourcePath = join(previousDir, "generated", file);
    if (existsSync(sourcePath)) copyFileSync(sourcePath, join(bundleDir, "generated", file));
  }

  await install(bundleDir, runner);
  migrateLocalEditionClientProjectLabels(bundleDir, previousDir);
  // After path-relabel migration, also migrate any stale URL-shape codex
  // MCP entries to the current stdio command shape. Runs on every
  // update so an operator who skipped install-time migration still gets
  // corrected.
  const codexMigrations = migrateAllCodexConfigs(bundleDir);
  for (const result of codexMigrations) {
    if (result.migrated) {
      console.log(`[update] Migrated stale codex MCP entry: ${result.path} (agent=${result.agentId}, tool-bundle=${result.toolBundle}, backup=${result.backupPath})`);
    } else if (result.reason && result.reason !== "file does not exist" && result.reason !== "no stale [mcp_servers.datacore] url= entry") {
      console.warn(`[update] Codex MCP migration skipped for ${result.path}: ${result.reason}`);
    }
  }

}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length !== 1) {
    console.error("Usage: ./update-datacore-local.sh <previous-local-edition-directory>");
    return 1;
  }
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    await updateLocalEdition(bundleDir, argv[0]);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
