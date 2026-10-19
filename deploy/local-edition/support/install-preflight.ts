// Install pre-flight checks. Run AFTER ensureLocalEnv has finished
// writing the bundle's .env, but BEFORE any docker operation. This
// gives the install a fail-fast gate: configuration errors abort the
// install with NO destructive side effects (no images loaded, no
// containers recreated, no token mint, no bridge restart).
//
// Verification-gap fix roadmap step 5b — transactional install
// (fail-fast portion). The acceptance criterion from the roadmap is:
// "kill the install at any point during execution; the previous
// deployed bundle is still fully functional." Pre-flight closes the
// window BEFORE docker compose up; post-install doctor (step 5a)
// closes the window AFTER. Between them is the irreducible
// compose-up boundary, which true transactional staging (out of
// scope for this commit) would address.
//
// What pre-flight catches (each check maps to an install-source bug
// that the 2026-06-06 CI smoke work surfaced):
//
//   Bug #11 (fresh-install agent-ID requirement): a clean install
//     hit "Missing DATACORE_COORDINATOR_AGENT_ID in bundle .env"
//     because ensureLocalEnv's fillMissingFromTemplate copied empty
//     to empty. Fixed at the source in install-env-config.ts
//     (ensureAgentIdDefault); pre-flight is the safety net.
//
//   Bug #12 (postgres-password race): on some timings, postgres was
//     created with the still-on-disk POSTGRES_PASSWORD placeholder
//     while runtime read the rewritten value, causing auth failure.
//     ensureLocalEnv's ensureSecret should prevent this but the
//     timing window can re-open if ensureSecret somehow misses. Pre-
//     flight asserts no "change-me-" prefix remains in .env.
//
//   Bug #13 (bundle build doesn't substitute coordinator/gateway
//     version placeholders): the bundle ships .env.example with
//     literal `__DATACORE_*_VERSION__` for coordinator and gateway
//     image tags. Pre-flight catches the leftover "__" markers
//     before docker tries to pull non-existent image tags.

import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

import { parseEnvFile, stripSurroundingShellQuotes } from "@datacore/workspace-tooling/env-file";

import { readInstallEnv } from "./install-env";

export interface PreflightCheck {
  readonly name: string;
  readonly status: "ok" | "fail";
  readonly detail?: string;
  readonly remediation?: string;
}

export interface PreflightReport {
  readonly checks: readonly PreflightCheck[];
  readonly ok: number;
  readonly fail: number;
}

const REQUIRED_AGENT_ID_KEYS = [
  "DATACORE_COORDINATOR_AGENT_ID",
  "DATACORE_LOCAL_WORKER_AGENT_ID",
  "DATACORE_GATEWAY_AGENT_ID",
  "DATACORE_GATEWAY_CALLER_AGENT_ID",
  "DATACORE_CLAUDE_DESKTOP_AGENT_ID",
  "DATACORE_CLAUDE_CODE_AGENT_ID",
] as const;

const REQUIRED_SECRET_KEYS = [
  "POSTGRES_PASSWORD",
  "DATACORE_HTTP_API_KEY",
  "DATACORE_ENCRYPTION_KEY",
  "PROVIDER_STUB_API_KEY",
  "DATACORE_WORKER_BRIDGE_TOKEN",
] as const;

const REQUIRED_IMAGE_KEYS = [
  "DATACORE_RUNTIME_IMAGE",
  "DATACORE_COORDINATOR_IMAGE",
  "DATACORE_GATEWAY_IMAGE",
  "POSTGRES_IMAGE",
] as const;

function ok(name: string, detail?: string): PreflightCheck {
  return detail !== undefined ? { name, status: "ok", detail } : { name, status: "ok" };
}

function fail(name: string, detail: string, remediation?: string): PreflightCheck {
  return remediation !== undefined
    ? { name, status: "fail", detail, remediation }
    : { name, status: "fail", detail };
}

/**
 * Read the bundle .env and run a focused set of static validation
 * checks. Each check returns either `ok` or `fail` with a clear
 * detail and an actionable remediation hint. Errors during read
 * surface as a single fail check rather than throwing — pre-flight
 * is read-only and should always produce a report.
 */
export function runInstallPreflight(bundleDir: string): PreflightReport {
  const checks: PreflightCheck[] = [];

  // Defensive: bundleDir must be a directory and contain .env.
  if (!existsSync(bundleDir) || !statSync(bundleDir).isDirectory()) {
    return {
      checks: [fail("preflight:bundle_dir", `bundleDir does not exist or is not a directory: ${bundleDir}`)],
      ok: 0,
      fail: 1,
    };
  }
  const envPath = join(bundleDir, ".env");
  if (!existsSync(envPath)) {
    return {
      checks: [fail("preflight:env_file", `bundle .env not found: ${envPath}`, "Run ensureLocalEnv() first, or extract the bundle properly")],
      ok: 0,
      fail: 1,
    };
  }

  // Read the install's typed env view first — readInstallEnv throws
  // on missing required fields with a clear message; we catch and
  // surface as a single fail check, treating it as the structural
  // sanity gate.
  try {
    readInstallEnv(bundleDir);
  } catch (error) {
    return {
      checks: [fail("preflight:env_readable", `cannot read bundle env: ${(error as Error).message}`, "Run ensureLocalEnv() to populate missing required fields, or remediate the .env directly")],
      ok: 0,
      fail: 1,
    };
  }
  checks.push(ok("preflight:env_readable", `.env validated by readInstallEnv()`));

  // Use parseEnvFile for raw lookups beyond the typed InstallEnv shape
  // (image tags, derived URLs, secrets). The file already exists +
  // parsed cleanly because readInstallEnv just consumed it above.
  const raw = parseEnvFile(envPath) as Record<string, string>;

  // Check 1: Agent IDs non-empty. ensureLocalEnv applies canonical
  // defaults so this should always pass after the fix landed in this
  // release; pre-flight is the safety net.
  for (const key of REQUIRED_AGENT_ID_KEYS) {
    const value = raw[key];
    if (!value || !value.trim()) {
      checks.push(fail(
        `preflight:agent_id:${key}`,
        `required agent-id ${key} is empty in ${envPath}`,
        `set ${key} in .env to a canonical default (e.g. "coordinator-main") or re-run install (ensureLocalEnv will apply defaults)`,
      ));
    } else {
      checks.push(ok(`preflight:agent_id:${key}`, value));
    }
  }

  // Check 2: No "change-me-" placeholders remain for required
  // secret fields. ensureSecret should have replaced them. If any
  // remain, postgres / runtime / coordinator may auth-mismatch and
  // the install will fail downstream with a confusing error.
  for (const key of REQUIRED_SECRET_KEYS) {
    const value = raw[key];
    if (!value || value.startsWith("change-me-")) {
      checks.push(fail(
        `preflight:secret:${key}`,
        `${key} is missing or still has the .env.example placeholder ("change-me-…")`,
        "re-run ensureSecret() via the install entry point, or write a real value (openssl rand -hex 32) into .env",
      ));
    } else {
      checks.push(ok(`preflight:secret:${key}`));
    }
  }

  // Check 3: DATACORE_DATABASE_URL password matches POSTGRES_PASSWORD.
  // ensureLocalEnv rebuilds this derived field from the password but
  // if it ever drifts, postgres init and runtime auth disagree.
  // Catches the postgres-password race I observed in step 4 smoke
  // testing. (env shape: DATACORE_DATABASE_URL is included by
  // readInstallEnv via INSTALL_ENV_KEYS.)
  const dbUrl = raw.DATACORE_DATABASE_URL;
  const pgPassword = raw.POSTGRES_PASSWORD;
  if (!dbUrl) {
    checks.push(fail(
      "preflight:database_url:present",
      "DATACORE_DATABASE_URL is missing",
      "re-run ensureLocalEnv() to rebuild the derived URL from POSTGRES_PASSWORD",
    ));
  } else if (!pgPassword) {
    // Already caught by REQUIRED_SECRET_KEYS check above; skip the
    // dependent assertion.
    checks.push(ok("preflight:database_url:matches_password", "skipped: POSTGRES_PASSWORD already flagged"));
  } else {
    const expected = `postgres://datacore:${pgPassword}@postgres:5432/datacore`;
    if (dbUrl !== expected) {
      checks.push(fail(
        "preflight:database_url:matches_password",
        `DATACORE_DATABASE_URL password does not match POSTGRES_PASSWORD (URL: ${dbUrl.slice(0, 40)}…)`,
        "re-run ensureLocalEnv() to rebuild the derived URL, or align the password in DATACORE_DATABASE_URL with POSTGRES_PASSWORD",
      ));
    } else {
      checks.push(ok("preflight:database_url:matches_password"));
    }
  }

  // Check 4: Image tags don't contain the bundle-build placeholder
  // marker "__…__". If any do, bundle build's template substitution
  // missed them and docker compose will fail when it tries to pull
  // a non-existent tag.
  for (const key of REQUIRED_IMAGE_KEYS) {
    const value = raw[key];
    if (!value) {
      checks.push(fail(
        `preflight:image:${key}`,
        `${key} is missing from .env`,
        "re-run ensureLocalEnv() to pin the image tag from the template",
      ));
    } else if (/__[A-Z_]+__/.test(value)) {
      checks.push(fail(
        `preflight:image:${key}`,
        `${key} contains an unsubstituted bundle-build placeholder: ${value}`,
        "rebuild the bundle (deploy/local-edition/bundle/build.sh) so the template substitution can complete",
      ));
    } else {
      checks.push(ok(`preflight:image:${key}`, value));
    }
  }

  // Check 5: DATACORE_WORKER_PROJECT_WORKSPACES is valid JSON.
  // host-worker-bridge requires this to be a non-empty JSON object
  // mapping project names to host workspace paths. If invalid, the
  // bridge throws on startup and the install's bridge restart fails.
  const workspaces = stripSurroundingShellQuotes(raw.DATACORE_WORKER_PROJECT_WORKSPACES ?? "");
  if (!workspaces) {
    checks.push(fail(
      "preflight:worker_project_workspaces:present",
      "DATACORE_WORKER_PROJECT_WORKSPACES is missing or empty",
      "set DATACORE_WORKER_PROJECT_WORKSPACES in .env to a JSON object mapping project names to host paths, e.g. {\"my-project\":\"/Users/me/Developer/my-repo\"}",
    ));
  } else {
    try {
      const parsed = JSON.parse(workspaces);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        checks.push(fail(
          "preflight:worker_project_workspaces:shape",
          "DATACORE_WORKER_PROJECT_WORKSPACES is not a JSON object",
          "set DATACORE_WORKER_PROJECT_WORKSPACES to a JSON object mapping project name strings to host path strings",
        ));
      } else {
        const entries = Object.entries(parsed as Record<string, unknown>);
        if (entries.length === 0) {
          checks.push(fail(
            "preflight:worker_project_workspaces:non_empty",
            "DATACORE_WORKER_PROJECT_WORKSPACES is an empty JSON object",
            "add at least one project name -> host path mapping; the host-worker-bridge throws on empty",
          ));
        } else {
          const bad = entries.find(([k, v]) => !k.trim() || typeof v !== "string" || !v.trim());
          if (bad) {
            checks.push(fail(
              "preflight:worker_project_workspaces:entries",
              `DATACORE_WORKER_PROJECT_WORKSPACES has a malformed entry (${JSON.stringify(bad)})`,
              "every entry must be a non-empty project-name string mapped to a non-empty host-path string",
            ));
          } else {
            checks.push(ok("preflight:worker_project_workspaces:entries", `${entries.length} project(s) mapped`));
          }
        }
      }
    } catch (error) {
      checks.push(fail(
        "preflight:worker_project_workspaces:json",
        `DATACORE_WORKER_PROJECT_WORKSPACES is not valid JSON: ${(error as Error).message}`,
        "set DATACORE_WORKER_PROJECT_WORKSPACES to a JSON-parseable string, e.g. {\"my-project\":\"/Users/me/Developer/my-repo\"}",
      ));
    }
  }

  const okCount = checks.filter((c) => c.status === "ok").length;
  const failCount = checks.filter((c) => c.status === "fail").length;
  return { checks, ok: okCount, fail: failCount };
}

/**
 * Format a PreflightReport as human-readable text. Mirrors the
 * formatting style of `formatDoctorReport()` so install transcripts
 * remain visually consistent regardless of which gate ran.
 */
export function formatPreflightReport(report: PreflightReport): { readonly text: string; readonly exitCode: number } {
  const lines: string[] = [];
  lines.push("install pre-flight report");
  lines.push("─".repeat(70));
  for (const c of report.checks) {
    const marker = c.status === "ok" ? "✓" : "✗";
    lines.push(`${marker} ${c.status.toUpperCase().padEnd(4)} ${c.name}`);
    if (c.detail) lines.push(`    ${c.detail}`);
    if (c.remediation) lines.push(`    → remediation: ${c.remediation}`);
  }
  lines.push("─".repeat(70));
  lines.push(`summary: ${report.ok} ok, ${report.fail} fail (${report.ok + report.fail} total)`);
  return { text: lines.join("\n") + "\n", exitCode: report.fail > 0 ? 1 : 0 };
}
