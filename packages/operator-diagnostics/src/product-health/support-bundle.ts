import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  copyIfAllowed,
  createStagedTarGz,
  supportBundleExcludes,
  supportBundleIndexDocs,
  supportBundleReadinessDoc,
  SUPPORT_BUNDLE_MANIFEST_FILE,
  writeSupportBundleManifest,
  writeGitSummaries,
} from "../support-bundle.ts";
import { timestamp } from "../time.ts";
import { toPosixPath } from "@datacore/workspace-tooling/paths";
import type { SupportBundleArgs } from "./types.ts";

const supportBundleIncludeFiles = [
  supportBundleReadinessDoc,
  "docs/product/idea-to-product-lifecycle-target.md",
  "compatibility/full-platform.json",
  "docker-compose.yml",
  ".env.example",
  "deploy/compose/.env.example",
  "deploy/compose/coordinator.env.example",
  "deploy/compose/gateway.env.example",
] as const;

function stageFile(stageDir: string, arcname: string, sourcePath: string): void {
  copyIfAllowed(sourcePath, join(stageDir, ...arcname.split("/")), arcname);
}

export function buildSupportBundle(args: SupportBundleArgs): string {
  mkdirSync(args.healthDir, { recursive: true });
  mkdirSync(args.outDir, { recursive: true });

  writeGitSummaries(args.healthDir);
  const manifestPath = writeSupportBundleManifest(join(args.healthDir, SUPPORT_BUNDLE_MANIFEST_FILE), {
    excludes: supportBundleExcludes,
    includes: [
      "product-health events, summary, logs, and task drafts",
      "selected non-secret authority docs and templates",
      "git status and changed-file summaries",
    ],
    purpose: "Sanitized product-health support evidence",
  });

  const bundlePath = join(args.outDir, `product-health-support-bundle-${timestamp()}.tar.gz`);
  createStagedTarGz(bundlePath, "datacore-product-health-support-bundle-", (stageDir) => {
    for (const entry of Array.from(new Bun.Glob("*").scanSync({ cwd: args.healthDir })).sort()) {
      const sourcePath = join(args.healthDir, entry);
      const arcname = `product-health/${entry}`;
      if (sourcePath === bundlePath || sourcePath === manifestPath) {
        continue;
      }
      stageFile(stageDir, arcname, sourcePath);
    }

    stageFile(stageDir, `product-health/${SUPPORT_BUNDLE_MANIFEST_FILE}`, manifestPath);
    for (const includeFile of [...supportBundleIndexDocs, ...supportBundleIncludeFiles]) {
      stageFile(stageDir, `repo/${includeFile}`, includeFile);
    }
  });

  return toPosixPath(bundlePath);
}
