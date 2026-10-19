import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isSensitivePath, SENSITIVE_TEXT } from "./sensitivity.ts";
import { utcNow } from "./time.ts";
import { writeJson } from "./json.ts";
import { isExecutableNotFound, spawnCapturedCommand } from "./process.ts";

interface SupportBundleManifestInput {
  readonly excludes: readonly string[];
  readonly includes: readonly string[];
  readonly purpose: string;
}

export const supportBundleExcludes = [
  "generated env files",
  "tokens, passwords, and secrets",
  "runtime data directories",
  "Local Edition generated client tokens and worker registries",
  "captured memory helper outputs, projection manifests, transcripts, and opaque model/tool payloads",
  "host-worker bridge run logs",
] as const;

export const supportBundleIndexDocs = [
  "README.md",
  "docs/documentation-map.md",
] as const;

export const supportBundleReadinessDoc = "docs/operations/product-health-and-release-readiness.md";
export const SUPPORT_BUNDLE_MANIFEST_FILE = "support-bundle-manifest.json";

export function captureCommandOutput(command: readonly string[], cwd?: string): string {
  const result = spawnCapturedCommand(command, { cwd, stdin: "ignore" });
  if (isExecutableNotFound(result.error)) {
    return `command not found: ${command[0]}\n`;
  }
  return `${result.stdout ?? ""}${result.stderr ?? ""}`;
}

export function writeGitSummaries(outputDir: string, cwd?: string): void {
  writeFileSync(join(outputDir, "git-status.txt"), captureCommandOutput(["git", "status", "--short"], cwd), "utf8");
  writeFileSync(join(outputDir, "git-changed-files.txt"), captureCommandOutput(["git", "diff", "--name-only"], cwd), "utf8");
}

export function copyIfAllowed(sourcePath: string, targetPath: string, arcname = targetPath): void {
  if (!existsSync(sourcePath) || !statSync(sourcePath).isFile()) {
    return;
  }
  if (isSensitivePath(sourcePath) || isSensitivePath(arcname)) {
    return;
  }
  mkdirSync(dirname(targetPath), { recursive: true });
  cpSync(sourcePath, targetPath);
}

export function writeSupportBundleManifest(path: string, input: SupportBundleManifestInput): string {
  writeJson(path, {
    created_at: utcNow(),
    excludes: input.excludes,
    includes: input.includes,
    purpose: input.purpose,
  });
  return path;
}

function createTarGz(bundlePath: string, stageDir: string): void {
  const result = spawnCapturedCommand(["tar", "-czf", bundlePath, "-C", stageDir, "."], { stdin: "ignore" });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`tar failed with exit ${result.status}: ${result.stderr || result.stdout}`);
  }
}

export function createStagedTarGz(bundlePath: string, prefix: string, populate: (stageDir: string) => void): void {
  const stageDir = mkdtempSync(join(tmpdir(), prefix));
  try {
    populate(stageDir);
    createTarGz(bundlePath, stageDir);
  } finally {
    rmSync(stageDir, { force: true, recursive: true });
  }
}

export function verifyTarGzBundle(bundlePath: string): [boolean, string[]] {
  const problems: string[] = [];
  const list = spawnCapturedCommand(["tar", "-tzf", bundlePath]);
  if (list.status !== 0) return [false, [`failed to list bundle: ${list.stderr || list.stdout}`]];
  for (const member of list.stdout.split(/\r?\n/).filter(Boolean)) {
    if (isSensitivePath(member)) {
      problems.push(`sensitive path included: ${member}`);
      continue;
    }
    const extract = spawnCapturedCommand(["tar", "-xOzf", bundlePath, member], { maxBuffer: 1_000_000 });
    if (extract.status !== 0) continue;
    if (SENSITIVE_TEXT.test(extract.stdout)) problems.push(`possible secret-like assignment in ${member}`);
  }
  return [problems.length === 0, problems];
}
