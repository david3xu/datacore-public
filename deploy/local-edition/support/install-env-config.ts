// Owns Local Edition bundle env initialization and operator-state inheritance.
import { copyFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { type EnvFile, readEnvFileWithOrderOrEmpty, renderEnv } from "@datacore/workspace-tooling/env-file";

const localEnvOutputOrder = [
  "DATACORE_LOCAL_EDITION_VERSION",
  "DATACORE_HOME",
  "DATACORE_RUNTIME_IMAGE",
  "DATACORE_COORDINATOR_IMAGE",
  "DATACORE_GATEWAY_IMAGE",
  "POSTGRES_IMAGE",
  "DATACORE_LOCAL_ENABLE_LITELLM",
  "DATACORE_HTTP_PORT",
  "COORDINATOR_HTTP_PORT",
  "GATEWAY_HTTP_PORT",
  "PROVIDER_STUB_PORT",
  "DATACORE_WORKER_BRIDGE_PORT",
  "DATACORE_WORKER_BRIDGE_TOKEN",
  "DATACORE_WORKER_PROJECT_WORKSPACES",
  // Host-worker-bridge operator settings, read by the bridge process rather than
  // by compose, so nothing else in the install recreates them. renderEnv no longer
  // needs this list to PRESERVE them (parser.ts emits any value it is handed), but
  // listing them means a fresh install writes them beside the other bridge keys
  // instead of appended at the end.
  "DATACORE_CLAUDE_CODE_BIN",
  "DATACORE_CLI_WORKER_ROOT",
  "DATACORE_COORDINATOR_PROJECT_SCOPE",
  "DATACORE_COORDINATOR_AGENT_ID",
  "DATACORE_LOCAL_WORKER_AGENT_ID",
  "DATACORE_GATEWAY_AGENT_ID",
  "DATACORE_GATEWAY_CALLER_AGENT_ID",
  "DATACORE_CLAUDE_DESKTOP_AGENT_ID",
  "DATACORE_CLAUDE_CODE_AGENT_ID",
  "POSTGRES_PASSWORD",
  "DATACORE_HTTP_API_KEY",
  "DATACORE_ENCRYPTION_KEY",
  "DATACORE_LITELLM_PORT",
  "DATACORE_LITELLM_MASTER_KEY",
  "DATACORE_LITELLM_IMAGE",
  "PROVIDER_STUB_API_KEY",
  "DATACORE_STORAGE_BACKEND",
  "DATACORE_SEARCH_BACKEND",
  "DATACORE_MEMORY_CAPTURE_ENABLED",
  "DATACORE_DATABASE_URL",
  "GATEWAY_CALLER_TOKEN",
];

export const ENV_LEGACY_DEFAULT_PROJECT = "DATACORE_DEFAULT_PROJECT";
export const ENV_LEGACY_RUNTIME_PROJECT = "DATACORE_RUNTIME_PROJECT";

export type LegacyProjectMigrationResult =
  | { readonly outcome: "noop" }
  | {
      readonly outcome: "dropped";
      readonly legacyValue: string;
      readonly runtimeProjectValue: string | null;
      readonly conflicted: boolean;
    };

/**
 * Drop the legacy DATACORE_DEFAULT_PROJECT env var from existing installs.
 * Project identity is selected by the door keeper/operator, so legacy
 * default values must not be promoted into runtime service config.
 */
export function migrateLegacyProjectEnv(env: EnvFile): LegacyProjectMigrationResult {
  const legacyValue = env.values[ENV_LEGACY_DEFAULT_PROJECT]?.trim() ?? "";
  const runtimeProjectRaw = env.values[ENV_LEGACY_RUNTIME_PROJECT];
  const runtimeProjectValue = runtimeProjectRaw === undefined ? null : runtimeProjectRaw.trim();
  const hasLegacy = legacyValue.length > 0;
  const hasRuntimeProject = runtimeProjectValue !== null && runtimeProjectValue.length > 0;
  if (!hasLegacy && !hasRuntimeProject) return { outcome: "noop" };
  const conflicted = hasLegacy && hasRuntimeProject && runtimeProjectValue !== legacyValue;
  delete env.values[ENV_LEGACY_DEFAULT_PROJECT];
  delete env.values[ENV_LEGACY_RUNTIME_PROJECT];
  const mutableOrder = env.order as Array<EnvFile["order"][number]>;
  for (let i = mutableOrder.length - 1; i >= 0; i--) {
    const item = mutableOrder[i];
    if (
      item.kind === "key"
      && (item.value === ENV_LEGACY_DEFAULT_PROJECT || item.value === ENV_LEGACY_RUNTIME_PROJECT)
    ) {
      mutableOrder.splice(i, 1);
    }
  }
  return { outcome: "dropped", legacyValue, runtimeProjectValue, conflicted };
}

function tokenHex(): string {
  return randomBytes(32).toString("hex");
}

function ensureSecret(values: Record<string, string>, key: string, marker: string): void {
  const value = values[key]?.trim() ?? "";
  if (!value || value === marker || value.startsWith("change-me-")) values[key] = tokenHex();
}

/**
 * Apply a canonical default for a required-string field when the
 * current value is missing, empty, whitespace-only, or a "change-me-"
 * placeholder. Mirrors ensureSecret's semantics but with a literal
 * default instead of a fresh tokenHex(). Used for agent IDs and other
 * required-string fields that have a single canonical default value
 * the install can safely choose for a fresh-install operator who
 * hasn't set one explicitly.
 *
 * This closes Bug #11 (fresh-install agent-ID requirement, uncovered
 * during the 2026-06-07 CI smoke work): .env.example ships agent-ID
 * fields empty so fillMissingFromTemplate copies an empty value to an
 * empty value, and the install fails downstream when readInstallEnv
 * validates non-empty. Pre-2026-06-07 installs could only ship if the
 * operator had a prior install to inherit from, or if they manually
 * pre-populated the agent IDs. After this fix, a truly clean install
 * gets the canonical defaults automatically, the same values doctor
 * already expects.
 */
function ensureAgentIdDefault(values: Record<string, string>, key: string, fallback: string): void {
  const value = values[key]?.trim() ?? "";
  if (!value || value.startsWith("change-me-")) values[key] = fallback;
}

function fillMissingFromTemplate(env: EnvFile, template: EnvFile, keys: readonly string[]): void {
  for (const key of keys) {
    if (env.values[key] === undefined && template.values[key] !== undefined) {
      env.values[key] = template.values[key];
    }
  }
}

/**
 * Fields the bundle owns and ALWAYS gets from the release artifact, never
 * from a prior install. If we inherited these from a prior install, the new
 * deployment would silently stay pinned to the previous bundle's version
 * and container images.
 */
const BUNDLE_OWNED_KEYS: readonly string[] = [
  "DATACORE_LOCAL_EDITION_VERSION",
  "DATACORE_RUNTIME_IMAGE",
  "DATACORE_COORDINATOR_IMAGE",
  "DATACORE_GATEWAY_IMAGE",
  "POSTGRES_IMAGE",
  "DATACORE_LITELLM_IMAGE",
];

/**
 * Fields that are deterministically derived from other fields by
 * ensureLocalEnv() (e.g. DATACORE_DATABASE_URL is built from
 * POSTGRES_PASSWORD). Inheriting them would freeze the derived value to
 * the prior install's input and de-sync it from the actually-active
 * password. Let ensureLocalEnv() rebuild them.
 */
const DERIVED_KEYS: readonly string[] = ["DATACORE_DATABASE_URL"];

const NON_INHERITABLE_KEYS: ReadonlySet<string> = new Set([...BUNDLE_OWNED_KEYS, ...DERIVED_KEYS]);

/**
 * Inherit operator-state values (ports, tokens, passwords, agent IDs,
 * operator preferences) from a prior-install .env into a freshly-created
 * bundle .env.
 *
 * This is what makes upgrade installs (new bundle dir, existing
 * compose-workspace state) reuse the SAME tokens/passwords/agent-IDs as
 * the prior install instead of auto-generating new ones. Without this,
 * ensureSecret() inside ensureLocalEnv() would replace every placeholder
 * with a fresh random hex, which then mismatches against:
 *   - the existing postgres volume's password
 *   - the running host-worker-bridge's token
 *   - the worker registry's agent identities
 *   - any client (Claude Desktop, Claude Code) holding old tokens
 *
 * Inheritance scope:
 *   - Bundle-owned fields (LOCAL_EDITION_VERSION, *_IMAGE) are NEVER
 *     inherited; ensureLocalEnv() pins them from the new bundle template.
 *   - Derived fields (DATACORE_DATABASE_URL) are NEVER inherited;
 *     ensureLocalEnv() rebuilds them from inputs.
 *   - Placeholder values (empty, "change-me-*") are skipped so an
 *     unfinished prior install does not poison a fresh one.
 *   - Everything else in the prior env that has a real value is copied.
 *
 * No-op if priorEnvPath does not exist.
 *
 * Returns the list of keys that were inherited so callers can surface
 * the upgrade-vs-fresh distinction to operators.
 */
export function inheritOperatorState(
  bundleEnvPath: string,
  priorEnvPath: string,
): { readonly inherited: readonly string[]; readonly priorPath: string | null } {
  if (!existsSync(priorEnvPath)) return { inherited: [], priorPath: null };
  const prior = readEnvFileWithOrderOrEmpty(priorEnvPath);
  const bundle = readEnvFileWithOrderOrEmpty(bundleEnvPath);
  const inherited: string[] = [];
  for (const [key, value] of Object.entries(prior.values)) {
    if (NON_INHERITABLE_KEYS.has(key)) continue;
    if (value === undefined || value === "") continue;
    if (value.startsWith("change-me-")) continue;
    bundle.values[key] = value;
    inherited.push(key);
  }
  if (inherited.length > 0) {
    writeFileSync(bundleEnvPath, renderEnv(bundle, localEnvOutputOrder), "utf8");
  }
  return { inherited, priorPath: priorEnvPath };
}

/**
 * P1-7 follow-up (caught during 2026-06-09 0.1.60 deploy):
 *
 * Operator-customized TOP-LEVEL files in the install dir that the
 * bundle does not ship as defaults. These are distinct from .env
 * (handled by inheritOperatorState above, which merges fields) and
 * from generated/* (recreated from templates on every install).
 *
 * Currently just pricing-per-model.json: the bundle ships
 * pricing-per-model.example.json (a template) but never creates
 * pricing-per-model.json. Operators copy the example once. When
 * DATACORE_PRICING_TABLE_PATH (in generated/azure-cli.env) points
 * at the install-relative path "<install-dir>/pricing-per-model.json",
 * every release upgrade lands in a new install dir without the file
 * and the cost-middleware fails to start with:
 *
 *   error: DATACORE_PRICING_TABLE_PATH points at .../pricing-per-model.json
 *   but the file does not exist.
 *
 * Caught during the 0.1.60 manual deploy when the kickstart failed
 * with this exact error. inheritOperatorStateFiles closes the gap
 * for the supported install path so the next operator-driven
 * release upgrade doesn't trip on the same thing.
 *
 * Convention: files in this list must be operator-owned (not
 * regenerated from .env values, not docker-volume-managed). Adding
 * a file here means "preserve verbatim across upgrades; never
 * overwrite if it already exists in the new install dir."
 */
const OPERATOR_STATE_FILES: readonly string[] = ["pricing-per-model.json"];

/**
 * Mirror operator-modified top-level files from a prior install dir
 * into the new install dir, where the bundle doesn't ship them.
 * Non-destructive: never overwrites a file that exists in the new
 * install. Skips silently when the prior install dir doesn't exist
 * (clean first install) or the file isn't present (operator never
 * customized it).
 *
 * Returns the list of file names that were inherited so the caller
 * can log them — same shape as inheritOperatorState's return.
 */
export function inheritOperatorStateFiles(
  newInstallDir: string,
  priorInstallDir: string,
): { readonly inherited: readonly string[] } {
  if (!existsSync(priorInstallDir)) return { inherited: [] };
  const inherited: string[] = [];
  for (const fileName of OPERATOR_STATE_FILES) {
    const priorPath = join(priorInstallDir, fileName);
    const newPath = join(newInstallDir, fileName);
    if (!existsSync(priorPath)) continue;
    if (existsSync(newPath)) continue; // never overwrite — operator may have already populated
    copyFileSync(priorPath, newPath);
    inherited.push(fileName);
  }
  return { inherited };
}

export function ensureLocalEnv(path: string, templatePath: string, defaultHome: string): void {
  const env = readEnvFileWithOrderOrEmpty(path);
  const template = readEnvFileWithOrderOrEmpty(templatePath);
  const projectMigration = migrateLegacyProjectEnv(env);
  if (projectMigration.outcome === "dropped") {
    if (projectMigration.conflicted) {
      console.warn(
        `[install-config] ${ENV_LEGACY_DEFAULT_PROJECT}=${projectMigration.legacyValue} found alongside ${ENV_LEGACY_RUNTIME_PROJECT}=${projectMigration.runtimeProjectValue ?? ""}; dropping both legacy project entries. Project identity must be selected at the task/event boundary.`,
      );
    } else {
      console.warn(
        "[install-config] Dropped legacy project env. Project identity must be selected at the task/event boundary.",
      );
    }
  }
  if (!env.values.DATACORE_HOME?.trim() || env.values.DATACORE_HOME.startsWith("change-me-")) env.values.DATACORE_HOME = defaultHome;
  ensureSecret(env.values, "DATACORE_HTTP_API_KEY", "change-me-generate-a-secret");
  ensureSecret(env.values, "DATACORE_ENCRYPTION_KEY", "change-me-generate-a-secret");
  ensureSecret(env.values, "POSTGRES_PASSWORD", "change-me-generate-a-password");
  ensureSecret(env.values, "PROVIDER_STUB_API_KEY", "change-me-generate-a-secret");
  ensureSecret(env.values, "DATACORE_WORKER_BRIDGE_TOKEN", "change-me-generate-a-secret");
  ensureSecret(env.values, "DATACORE_LITELLM_MASTER_KEY", "change-me-generate-a-secret");
  fillMissingFromTemplate(env, template, [
    "DATACORE_LITELLM_PORT",
    "DATACORE_LITELLM_IMAGE",
    "DATACORE_LOCAL_ENABLE_LITELLM",
    "DATACORE_WORKER_BRIDGE_PORT",
    "DATACORE_WORKER_PROJECT_WORKSPACES",
    "DATACORE_COORDINATOR_PROJECT_SCOPE",
    "DATACORE_COORDINATOR_AGENT_ID",
    "DATACORE_LOCAL_WORKER_AGENT_ID",
    "DATACORE_GATEWAY_AGENT_ID",
    "DATACORE_GATEWAY_CALLER_AGENT_ID",
    "DATACORE_CLAUDE_DESKTOP_AGENT_ID",
    "DATACORE_CLAUDE_CODE_AGENT_ID",
    "DATACORE_STORAGE_BACKEND",
    "DATACORE_SEARCH_BACKEND",
    "DATACORE_MEMORY_CAPTURE_ENABLED",
  ]);
  // Canonical agent-ID defaults applied AFTER the template-fill so an
  // operator who set values in their prior install (carried forward by
  // inheritOperatorState) keeps those values, while a truly clean
  // install with empty template gets the canonical defaults the rest
  // of the system (doctor, coordinator, gateway, bridge) already
  // expects. Date-rotated agent IDs use today's UTC date.
  //
  // The Claude Code slot is the lifecycle-operator identity, and its id must
  // contain the "lifecycle-operator" segment. Three other layers already treat
  // that slot that way and match on the segment rather than on the env var:
  // datacore-local-mcp-bridge derives the lifecycle_operator tool bundle from it,
  // role-skills.ts grants the bundle via targetAgentContains, and
  // executors.local-edition.example.json targets
  // claude-code-lifecycle-operator-local-<date> directly. This default previously
  // produced claude-code-local-<date>, which contains no such segment, so Runtime
  // fell the identity through to front_door and NO identity anywhere held
  // lifecycle_operator -- leaving stuck reviews unable to receive a verdict and
  // abandoned in_progress tasks unable to be recovered, with no actor permitted to
  // do either.
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  ensureAgentIdDefault(env.values, "DATACORE_COORDINATOR_AGENT_ID", "coordinator-main");
  ensureAgentIdDefault(env.values, "DATACORE_LOCAL_WORKER_AGENT_ID", "local-worker");
  ensureAgentIdDefault(env.values, "DATACORE_GATEWAY_AGENT_ID", "datacore-gateway");
  ensureAgentIdDefault(env.values, "DATACORE_GATEWAY_CALLER_AGENT_ID", "agent-alpha");
  ensureAgentIdDefault(env.values, "DATACORE_CLAUDE_DESKTOP_AGENT_ID", `claude-desktop-local-${today}`);
  ensureAgentIdDefault(env.values, "DATACORE_CLAUDE_CODE_AGENT_ID", `claude-code-lifecycle-operator-local-${today}`);
  env.values.DATACORE_DATABASE_URL = `postgres://datacore:${env.values.POSTGRES_PASSWORD}@postgres:5432/datacore`;
  for (const key of ["DATACORE_LOCAL_EDITION_VERSION", "DATACORE_RUNTIME_IMAGE", "DATACORE_COORDINATOR_IMAGE", "DATACORE_GATEWAY_IMAGE", "POSTGRES_IMAGE"]) {
    if (template.values[key] !== undefined) env.values[key] = template.values[key];
  }
  writeFileSync(path, renderEnv(env, localEnvOutputOrder), "utf8");
}

export function envValue(path: string, key: string): string {
  const value = readEnvFileWithOrderOrEmpty(path).values[key]?.trim();
  if (!value) throw new Error(`Missing ${key} in ${path}.`);
  return value;
}
