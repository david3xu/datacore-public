import { existsSync } from "node:fs";
import { join } from "node:path";
import { rootDir } from "../shared/paths";
import {
  forbiddenRootTestsDirectories,
  genericLifecycleReportTokens,
  lifecycleAuthorityRoots,
  lifecycleReportScanRoots,
  lifecycleReportSkippedRoots,
  lifecycleRuleLikePatterns,
  lifecycleVocabularyTokens,
  rootTestsAllowedTestFilePattern,
  rootTestsDir,
  rootTestsSourceLikeExtensions,
  taskPhaseVocabularyPattern,
  taskStatusVocabularyPattern,
} from "./lifecycle-policy";
import { isUnderAny } from "./file-scan";
import { read, walkFiles, walkSourceFiles } from "./check-support";
import type { Finding, LifecycleCandidate } from "./types";

function* lifecycleSources() {
  for (const root of lifecycleReportScanRoots) {
    for (const path of walkSourceFiles(root)) {
      if (isUnderAny(path, lifecycleAuthorityRoots) || isUnderAny(path, lifecycleReportSkippedRoots)) {
        continue;
      }
      yield { path, content: read(path) };
    }
  }
}

export function lifecycleOwnershipCandidates(): LifecycleCandidate[] {
  const candidates: LifecycleCandidate[] = [];

  for (const { path, content } of lifecycleSources()) {
    const tokens = lifecycleVocabularyTokens.filter((token) => content.includes(`"${token}"`) || content.includes(`'${token}'`));
    if (tokens.length < 2) {
      continue;
    }
    if (tokens.every((token) => genericLifecycleReportTokens.has(token))) {
      continue;
    }
    if (!lifecycleRuleLikePatterns.some((pattern) => pattern.test(content))) {
      continue;
    }

    candidates.push({
      path,
      tokens,
      message: "possible lifecycle vocabulary/rule ownership outside Runtime authority roots",
    });
  }

  return candidates.sort((left, right) => left.path.localeCompare(right.path));
}

export function checkLifecycleVocabularyBoundaries(): Finding[] {
  const findings: Finding[] = [];

  for (const { path, content } of lifecycleSources()) {
    if (taskPhaseVocabularyPattern.test(content)) {
      findings.push({
        path,
        message: "task phase vocabulary must come from @datacore/lifecycle-vocabulary TASK_PHASES",
      });
    }
    if (taskStatusVocabularyPattern.test(content)) {
      findings.push({
        path,
        message: "task status vocabulary must come from @datacore/lifecycle-vocabulary TASK_STATUSES",
      });
    }
  }

  return findings;
}

export function checkRootTestsBoundaries(): Finding[] {
  const findings: Finding[] = [];

  for (const path of forbiddenRootTestsDirectories) {
    if (existsSync(join(rootDir, path))) {
      findings.push({
        path,
        message: "root tests must not own proof harness or script implementation directories; use top-level proofs/ or the owning script/package/service test home",
      });
    }
  }

  for (const path of walkFiles(rootTestsDir)) {
    if (
      rootTestsSourceLikeExtensions.some((extension) => path.endsWith(extension)) &&
      !rootTestsAllowedTestFilePattern.test(path)
    ) {
      findings.push({
        path,
        message: "root tests may contain test/spec files and docs only; executable proof harnesses belong under top-level proofs/",
      });
    }
  }

  return findings;
}
