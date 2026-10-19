#!/usr/bin/env bun
/**
 * P3-3: Local Edition provider key rotation — env-file updates + ordered
 * service restart for bounded-blip credential rotation.
 */

import { copyFileSync, existsSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";

import {
  type EnvFile,
  parseEnvFileWithOrder,
  readEnvFileWithOrderOrEmpty,
  renderEnv,
} from "@datacore/workspace-tooling/env-file";

import { AZURE_CLI_ENV_RELATIVE, buildBundlePath } from "./local-bundle-paths";
import { composeCommand } from "./local-compose-command";
import { defaultRunner, type CommandRunner } from "./local-process";
import { startCostMiddleware } from "./start-cost-middleware";
import { stopCostMiddleware } from "./stop-cost-middleware";

/** Keys written to bundle `.env` (docker compose + litellm container). */
export const BUNDLE_PROVIDER_KEY_FIELDS = [
  "DATACORE_LITELLM_MASTER_KEY",
  "DATACORE_AZURE_OPENAI_API_KEY",
  "DATACORE_AZURE_OPENAI_GPT55_API_KEY",
] as const;

/** Keys written to `generated/azure-cli.env` (sidecars + wrappers). */
export const AZURE_CLI_PROVIDER_KEY_FIELDS = [
  "DATACORE_LITELLM_API_KEY",
  "DATACORE_AZURE_OPENAI_API_KEY",
  "DATACORE_AZURE_OPENAI_GPT55_API_KEY",
] as const;

export type ProviderKeyField =
  | (typeof BUNDLE_PROVIDER_KEY_FIELDS)[number]
  | (typeof AZURE_CLI_PROVIDER_KEY_FIELDS)[number];

export type RotationMode = "dry-run" | "apply";

export interface RotationOptions {
  readonly mode: RotationMode;
  readonly restart: boolean;
  readonly now?: () => Date;
}

export interface RotationFileChange {
  readonly path: string;
  readonly keys: readonly string[];
  readonly backupPath: string | null;
}

export interface RotationPlan {
  readonly bundleDir: string;
  readonly updates: Readonly<Record<string, string>>;
  readonly fileChanges: readonly RotationFileChange[];
  readonly restartSteps: readonly string[];
}

export interface RotationResult extends RotationPlan {
  readonly applied: boolean;
  readonly health: readonly { readonly name: string; readonly ok: boolean; readonly detail: string }[];
}

export function generateLitellmMasterKey(): string {
  return randomBytes(32).toString("hex");
}

/** Keep middleware/wrapper LiteLLM bearer aligned with compose master key. */
export function expandProviderKeyUpdates(updates: Readonly<Record<string, string>>): Record<string, string> {
  const expanded: Record<string, string> = { ...updates };
  const master = expanded.DATACORE_LITELLM_MASTER_KEY?.trim();
  if (master) {
    expanded.DATACORE_LITELLM_API_KEY = master;
  }
  return expanded;
}

function backupPathFor(path: string, when: Date): string {
  const stamp = when.toISOString().replace(/[:.]/g, "-");
  return `${path}.bak-${stamp}`;
}

function mergeEnvUpdates(env: EnvFile, keys: readonly string[], updates: Readonly<Record<string, string>>): {
  readonly env: EnvFile;
  readonly changed: readonly string[];
} {
  const values = { ...env.values };
  const changed: string[] = [];
  for (const key of keys) {
    const next = updates[key];
    if (typeof next !== "string" || next.length === 0) continue;
    if (values[key] === next) continue;
    values[key] = next;
    changed.push(key);
  }
  return { env: { values, order: env.order }, changed };
}

export function buildRotationPlan(
  bundleDir: string,
  rawUpdates: Readonly<Record<string, string>>,
  options: Pick<RotationOptions, "restart">,
): RotationPlan {
  const updates = expandProviderKeyUpdates(rawUpdates);
  const bundleEnvPath = join(bundleDir, ".env");
  const azureCliPath = buildBundlePath(bundleDir, AZURE_CLI_ENV_RELATIVE);
  const fileChanges: RotationFileChange[] = [];

  const bundleMerge = mergeEnvUpdates(readEnvFileWithOrderOrEmpty(bundleEnvPath), BUNDLE_PROVIDER_KEY_FIELDS, updates);
  if (bundleMerge.changed.length > 0) {
    fileChanges.push({ path: bundleEnvPath, keys: bundleMerge.changed, backupPath: null });
  }

  const azureMerge = mergeEnvUpdates(readEnvFileWithOrderOrEmpty(azureCliPath), AZURE_CLI_PROVIDER_KEY_FIELDS, updates);
  if (azureMerge.changed.length > 0) {
    fileChanges.push({ path: azureCliPath, keys: azureMerge.changed, backupPath: null });
  }

  const restartSteps = options.restart
    ? [
        "docker compose up -d litellm",
        "stop-cost-middleware",
        "start-cost-middleware",
        "probe litellm /health/liveliness",
        "probe cost-middleware /healthz",
      ]
    : [];

  return { bundleDir, updates, fileChanges, restartSteps };
}

function writeEnvFile(path: string, env: EnvFile, appendOrder: readonly string[], backupAt: string): void {
  copyFileSync(path, backupAt);
  writeFileSync(path, renderEnv(env, appendOrder), "utf8");
}

export function applyRotationPlan(plan: RotationPlan, options: RotationOptions): RotationFileChange[] {
  if (options.mode === "dry-run") return [];
  const when = options.now?.() ?? new Date();
  const applied: RotationFileChange[] = [];
  for (const change of plan.fileChanges) {
    const backupPath = backupPathFor(change.path, when);
    const keys = change.path.includes("generated/")
      ? AZURE_CLI_PROVIDER_KEY_FIELDS
      : BUNDLE_PROVIDER_KEY_FIELDS;
    const env = mergeEnvUpdates(parseEnvFileWithOrder(change.path), keys, plan.updates).env;
    writeEnvFile(change.path, env, keys, backupPath);
    applied.push({ ...change, backupPath });
  }
  return applied;
}

export async function probeUrl(url: string, timeoutMs = 5_000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyProviderHealth(
  bundleDir: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<readonly { readonly name: string; readonly ok: boolean; readonly detail: string }[]> {
  const bundleEnv = existsSync(join(bundleDir, ".env"))
    ? parseEnvFileWithOrder(join(bundleDir, ".env")).values
    : {};
  const litellmPort = bundleEnv.DATACORE_LITELLM_PORT ?? env.DATACORE_LITELLM_PORT ?? "";
  const middlewarePort = bundleEnv.DATACORE_COST_MIDDLEWARE_PORT ?? env.DATACORE_COST_MIDDLEWARE_PORT ?? "";
  const checks: { readonly name: string; readonly url: string }[] = [];
  if (litellmPort) {
    checks.push({
      name: "litellm",
      url: `http://127.0.0.1:${litellmPort}/health/liveliness`,
    });
  }
  if (middlewarePort) {
    checks.push({
      name: "cost-middleware",
      url: `http://127.0.0.1:${middlewarePort}/healthz`,
    });
  }
  const results = [];
  for (const check of checks) {
    const ok = await probeUrl(check.url);
    results.push({ name: check.name, ok, detail: check.url });
  }
  return results;
}

export async function restartProviderStack(
  bundleDir: string,
  runner: CommandRunner,
): Promise<void> {
  const litellm = composeCommand(bundleDir, ["up", "-d", "litellm"], runner);
  const up = runner(litellm.command, litellm.args, { cwd: litellm.cwd });
  if (up.status !== 0) {
    throw new Error("docker compose up -d litellm failed during key rotation restart.");
  }
  await stopCostMiddleware(bundleDir);
  await startCostMiddleware(bundleDir);
}

export async function rotateProviderKeys(
  bundleDir: string,
  rawUpdates: Readonly<Record<string, string>>,
  options: RotationOptions,
  deps: { readonly runner?: CommandRunner } = {},
): Promise<RotationResult> {
  if (Object.keys(rawUpdates).length === 0) {
    throw new Error("No key updates supplied. Pass --set KEY=VALUE and/or --generate-litellm-master-key.");
  }
  const plan = buildRotationPlan(bundleDir, rawUpdates, { restart: options.restart });
  if (plan.fileChanges.length === 0) {
    throw new Error("No env files would change — verify keys and values.");
  }
  applyRotationPlan(plan, options);
  const applied = options.mode === "apply";
  if (applied && options.restart) {
    const runner = deps.runner;
    if (!runner) throw new Error("restart requires a command runner");
    await restartProviderStack(bundleDir, runner);
  }
  const health = applied ? await verifyProviderHealth(bundleDir) : [];
  if (applied && options.restart && health.some((entry) => !entry.ok)) {
    const failed = health.filter((entry) => !entry.ok).map((entry) => entry.name).join(", ");
    throw new Error(`Provider health check failed after rotation: ${failed}`);
  }
  return { ...plan, applied, health };
}

export interface ParsedRotateArgv {
  readonly bundleDir: string | null;
  readonly updates: Record<string, string>;
  readonly generateLitellmMasterKey: boolean;
  readonly dryRun: boolean;
  readonly restart: boolean;
  readonly help: boolean;
}

export function parseRotateArgv(argv: readonly string[]): ParsedRotateArgv {
  const updates: Record<string, string> = {};
  let bundleDir: string | null = null;
  let generateLitellmMasterKey = false;
  let dryRun = false;
  let restart = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg === "--restart") {
      restart = true;
      continue;
    }
    if (arg === "--generate-litellm-master-key") {
      generateLitellmMasterKey = true;
      continue;
    }
    if (arg === "--bundle-dir") {
      bundleDir = argv[++i] ?? null;
      continue;
    }
    if (arg.startsWith("--set=")) {
      const pair = arg.slice("--set=".length);
      const eq = pair.indexOf("=");
      if (eq <= 0) throw new Error(`Invalid --set value: ${pair}`);
      updates[pair.slice(0, eq)] = pair.slice(eq + 1);
      continue;
    }
    if (arg === "--set") {
      const pair = argv[++i];
      if (!pair || !pair.includes("=")) throw new Error("Usage: --set KEY=VALUE");
      const eq = pair.indexOf("=");
      updates[pair.slice(0, eq)] = pair.slice(eq + 1);
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return { bundleDir, updates, generateLitellmMasterKey, dryRun, restart, help };
}

export function rotationUsage(): string {
  return [
    "Usage: rotate-provider-keys.sh [options]",
    "",
    "Options:",
    "  --bundle-dir <path>           Local Edition install dir (default: script dir)",
    "  --set KEY=VALUE               Provider key to rotate (repeatable)",
    "  --generate-litellm-master-key Generate DATACORE_LITELLM_MASTER_KEY (+ sync API key)",
    "  --dry-run                     Show plan without writing env files",
    "  --restart                     After apply: restart litellm + cost middleware",
    "",
    "Examples:",
    "  ./rotate-provider-keys.sh --dry-run --set DATACORE_AZURE_OPENAI_API_KEY=new",
    "  ./rotate-provider-keys.sh --generate-litellm-master-key --restart",
  ].join("\n");
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const parsed = parseRotateArgv(argv);
  if (parsed.help) {
    console.log(rotationUsage());
    return 0;
  }
  const bundleDir =
    parsed.bundleDir ??
    process.env.DATACORE_LOCAL_BUNDLE_DIR ??
    join(import.meta.dir, "..");
  const updates = { ...parsed.updates };
  if (parsed.generateLitellmMasterKey) {
    updates.DATACORE_LITELLM_MASTER_KEY = generateLitellmMasterKey();
  }
  const mode: RotationMode = parsed.dryRun ? "dry-run" : "apply";
  if (parsed.restart && mode === "dry-run") {
    throw new Error("--restart requires apply mode (omit --dry-run).");
  }

  const plan = buildRotationPlan(bundleDir, updates, { restart: parsed.restart });
  console.log(prettyJson({ mode, plan }));

  if (mode === "dry-run") {
    return 0;
  }

  const result = await rotateProviderKeys(bundleDir, updates, { mode, restart: parsed.restart }, { runner: defaultRunner });
  console.log(prettyJson({ applied: result.applied, health: result.health }));
  return 0;
}

if (import.meta.main) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(errorMessage(error));
      process.exit(1);
    },
  );
}
