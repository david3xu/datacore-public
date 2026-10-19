import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { verifyTarGzBundle } from "../support-bundle.ts";
import { Doctor, type DoctorSummary } from "./doctor";
import { writeBundle } from "./support-bundle";
import { writeTaskDrafts } from "./task-drafts";
import { writeJson } from "../json.ts";
import { relativeToRoot } from "./utils";

interface FinalizeResult {
  readonly bundlePath: string;
  readonly finalOk: boolean;
  readonly summary: DoctorSummary;
}

export function finalizeDoctorRun(doctor: Doctor, outDir: string): FinalizeResult {
  let summary = doctor.writeSummary();
  writeTaskDrafts(outDir, summary, doctor.events);
  const firstBundlePath = writeBundle(outDir);
  const [ok, problems] = verifyTarGzBundle(firstBundlePath);
  writeJson(join(outDir, "support-bundle-scan.json"), { ok, problems, bundle: firstBundlePath });
  doctor.record("support bundle denylist scan", ok ? "pass" : "fail", "blocked", ok ? "support bundle contains no denied paths or secret-like assignments" : "support bundle scan found denied content", {
    evidence: relativeToRoot(join(outDir, "support-bundle-scan.json")),
    bundle: relativeToRoot(firstBundlePath),
  });
  summary = doctor.writeSummary();
  writeTaskDrafts(outDir, summary, doctor.events);
  const bundlePath = writeBundle(outDir);
  if (bundlePath !== firstBundlePath && existsSync(firstBundlePath)) rmSync(firstBundlePath, { force: true });
  const [finalOk, finalProblems] = verifyTarGzBundle(bundlePath);
  writeJson(join(outDir, "support-bundle-scan.json"), { ok: finalOk, problems: finalProblems, bundle: bundlePath });

  return { bundlePath, finalOk, summary };
}
