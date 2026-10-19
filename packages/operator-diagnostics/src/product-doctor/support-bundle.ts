import { join, relative } from "node:path";
import { walkFiles } from "../files.ts";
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
import {
  PRODUCT_HEALTH_ARTIFACT_DIRECTORY,
  PRODUCT_READINESS_BUNDLE_FILES,
} from "../product-readiness/artifacts.ts";
import { ROOT } from "./constants";

const productDoctorSupportBundleDocs = [
  "docs/operations/live-datacore-cutover-readiness.md",
  "docs/operations/live-datacore-cutover-runbook.md",
  "docs/archive/operations/dcp-mig13-coordinator-cutover-report.md",
  supportBundleReadinessDoc,
  "docs/product/real-product-readiness-and-live-disable-plan.md",
  "docs/operations/dcp-ready1-parallel-observation.md",
  "docs/operations/dcp-ready1-live-client-reaudit.md",
] as const;

export function writeBundle(outDir: string): string {
  writeSupportBundleManifest(join(outDir, SUPPORT_BUNDLE_MANIFEST_FILE), {
    excludes: supportBundleExcludes,
    includes: [
      "product doctor events, summary, service status, client audit, and task drafts",
      "product-health summary and task drafts when collected",
      "selected non-secret authority docs",
      "git status and changed-file summaries",
    ],
    purpose: "Sanitized product doctor support evidence",
  });
  writeGitSummaries(outDir, ROOT);

  const bundlePath = join(outDir, `product-doctor-support-bundle-${timestamp()}.tar.gz`);
  createStagedTarGz(bundlePath, "datacore-product-doctor-support-bundle-", (staging) => {
    for (const path of walkFiles(outDir)) {
      if (path === bundlePath || path.includes("support-bundle")) continue;
      const rel = relative(outDir, path);
      copyIfAllowed(path, join(staging, "product-doctor", rel));
    }
    for (const doc of [...supportBundleIndexDocs, ...productDoctorSupportBundleDocs]) {
      copyIfAllowed(join(ROOT, doc), join(staging, "repo", doc));
    }
    const healthDir = join(ROOT, PRODUCT_HEALTH_ARTIFACT_DIRECTORY);
    for (const name of [...PRODUCT_READINESS_BUNDLE_FILES, SUPPORT_BUNDLE_MANIFEST_FILE]) {
      copyIfAllowed(join(healthDir, name), join(staging, "product-health", name));
    }
  });

  return bundlePath;
}
