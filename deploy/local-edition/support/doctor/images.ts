import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { CommandRunner } from "../local-process";
import type { CheckResult } from "./types";
import { safeEnvValue, sha256Hex } from "./helpers";

// ───────────────────────────────────────────────────────────────────
// Bundle vs compose-workspace file consistency
// ───────────────────────────────────────────────────────────────────

export function checkBundleWorkspaceFileConsistency(spec: {
  readonly bundleDir: string;
  readonly composeWorkspaceDir: string | undefined;
}): readonly CheckResult[] {
  if (!spec.composeWorkspaceDir || !existsSync(spec.composeWorkspaceDir)) {
    return [
      {
        name: "bundle_workspace:dir",
        status: "skip",
        detail: spec.composeWorkspaceDir
          ? `compose-workspace dir does not exist: ${spec.composeWorkspaceDir}`
          : "no compose-workspace dir provided (single-source mode)",
      },
    ];
  }
  const bundleGenerated = join(spec.bundleDir, "generated");
  const workspaceGenerated = join(spec.composeWorkspaceDir, "generated");
  if (!existsSync(bundleGenerated) || !existsSync(workspaceGenerated)) {
    return [
      {
        name: "bundle_workspace:dir",
        status: "skip",
        detail: `one of the generated/ dirs is missing (bundle=${existsSync(bundleGenerated)}, workspace=${existsSync(workspaceGenerated)})`,
      },
    ];
  }
  const results: CheckResult[] = [];
  for (const entry of readdirSync(bundleGenerated).sort()) {
    const bundlePath = join(bundleGenerated, entry);
    const workspacePath = join(workspaceGenerated, entry);
    if (!existsSync(workspacePath)) continue;
    let bundleStat;
    try {
      bundleStat = statSync(bundlePath);
    } catch {
      continue;
    }
    if (!bundleStat.isFile()) continue;
    const bundleDigest = sha256Hex(readFileSync(bundlePath, "utf8"));
    const workspaceDigest = sha256Hex(readFileSync(workspacePath, "utf8"));
    if (bundleDigest === workspaceDigest) {
      results.push({
        name: `bundle_workspace:${entry}`,
        status: "ok",
        detail: `bundle and workspace ${entry} are identical`,
      });
    } else {
      results.push({
        name: `bundle_workspace:${entry}`,
        status: "fail",
        detail: `bundle/${entry} and workspace/${entry} differ (sha256 ${bundleDigest.slice(0, 12)}... vs ${workspaceDigest.slice(0, 12)}...)`,
        remediation: `cp ${bundlePath} ${workspacePath}, then docker compose up -d so containers re-read env_file`,
      });
    }
  }
  return results;
}

// ───────────────────────────────────────────────────────────────────
// Runtime image version consistency
// ───────────────────────────────────────────────────────────────────

/**
 * Generic image-consistency check used by all three services (runtime,
 * coordinator, gateway). Compares the image tag in three sources —
 * bundle .env, compose workspace .env (if mirrored), and the running
 * container — and reports them as agreeing or disagreeing.
 *
 * Extended in 0.1.38 (transactional install work) from the original
 * runtime-only check, because the SAME failure pattern surfaced on
 * EVERY 0.1.3X upgrade attempt: install runs with USE_EXISTING_IMAGES=1,
 * docker compose doesn't auto-recreate the container despite the
 * image tag changing in .env. The original check caught it for
 * runtime; coordinator and gateway needed equivalent coverage so the
 * doctor gate can detect mismatches across all three services at
 * once instead of one at a time.
 */
export function checkImageConsistency(spec: {
  readonly bundleDir: string;
  readonly composeWorkspaceDir: string | undefined;
  /** Display name used in the check id and remediation hint (e.g. "runtime", "coordinator"). */
  readonly serviceLabel: string;
  /** Env-file key holding the image tag (e.g. "DATACORE_RUNTIME_IMAGE"). */
  readonly imageEnvKey: string;
  /** Container name to docker-inspect (e.g. "datacore-local-runtime-1"). */
  readonly containerName: string;
  /** Short compose service name used in the remediation hint (e.g. "runtime"). */
  readonly composeService: string;
  readonly runner: CommandRunner;
}): CheckResult {
  const checkId = `${spec.serviceLabel}_image:consistency`;
  const bundleEnv = join(spec.bundleDir, ".env");
  const bundleImage = safeEnvValue(bundleEnv, spec.imageEnvKey);
  if (!bundleImage) {
    return {
      name: checkId,
      status: "skip",
      detail: `cannot read ${spec.imageEnvKey} from ${bundleEnv}`,
    };
  }
  let workspaceImage: string | undefined;
  if (spec.composeWorkspaceDir) {
    workspaceImage = safeEnvValue(join(spec.composeWorkspaceDir, ".env"), spec.imageEnvKey);
  }
  const inspectResult = spec.runner(
    "docker",
    ["inspect", "--format", "{{.Config.Image}}", spec.containerName],
    { capture: true },
  );
  if (inspectResult.status !== 0) {
    return {
      name: checkId,
      status: "fail",
      detail: `docker inspect ${spec.containerName} failed: ${(inspectResult.stderr ?? "").trim().slice(0, 200)}`,
      remediation: `verify ${spec.containerName} is running`,
    };
  }
  const runningImage = (inspectResult.stdout ?? "").trim();
  const sources = [
    { label: "bundle .env", value: bundleImage },
    ...(workspaceImage ? [{ label: "workspace .env", value: workspaceImage }] : []),
    { label: `container ${spec.containerName}`, value: runningImage },
  ];
  const distinct = new Set(sources.map((s) => s.value));
  if (distinct.size === 1) {
    return {
      name: checkId,
      status: "ok",
      detail: `all sources agree on ${runningImage}`,
    };
  }
  const breakdown = sources.map((s) => `${s.label}=${s.value}`).join("; ");
  return {
    name: checkId,
    status: "fail",
    detail: `sources disagree (${breakdown})`,
    remediation: `recreate the ${spec.composeService} container so it picks up the bundle .env: docker compose stop ${spec.composeService} && docker compose rm -f ${spec.composeService} && docker compose up -d ${spec.composeService}`,
  };
}

export function checkRuntimeImageConsistency(spec: {
  readonly bundleDir: string;
  readonly composeWorkspaceDir: string | undefined;
  readonly runtimeContainerName: string;
  readonly runner: CommandRunner;
}): CheckResult {
  return checkImageConsistency({
    bundleDir: spec.bundleDir,
    composeWorkspaceDir: spec.composeWorkspaceDir,
    serviceLabel: "runtime",
    imageEnvKey: "DATACORE_RUNTIME_IMAGE",
    containerName: spec.runtimeContainerName,
    composeService: "runtime",
    runner: spec.runner,
  });
}
