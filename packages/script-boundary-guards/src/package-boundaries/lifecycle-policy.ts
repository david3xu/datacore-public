export const lifecycleAuthorityRoots = [
  "services/runtime",
  "packages/lifecycle-vocabulary",
  "packages/runtime-contracts",
  "packages/runtime-client",
] as const;

export const lifecycleReportScanRoots = ["packages", "services", "scripts"] as const;
export const lifecycleReportSkippedRoots = [
  "packages/platform-test-support",
  "packages/script-boundary-guards",
] as const;

export const lifecycleVocabularyTokens = [
  "active_rework",
  "approved",
  "assigned",
  "blocked",
  "close",
  "completed",
  "created",
  "decision",
  "delegate",
  "escalated",
  "failed",
  "implementation",
  "in_progress",
  "missing_decision_readiness",
  "missing_lesson_capture",
  "missing_required_evidence",
  "missing_review_verdict",
  "no_eligible_worker",
  "research",
  "review",
  "rework",
  "rework_requested",
  "task_blocked",
] as const;

export const genericLifecycleReportTokens = new Set(["blocked", "close", "failed"]);

export const lifecycleRuleLikePatterns = [
  /\bas const\b/u,
  /\bnew\s+Set\s*</u,
  /\bnew\s+Set\s*\(/u,
  /\bRecord\s*</u,
  /\btype\s+\w*(?:Lifecycle|Phase|Status|Verdict|Readiness|Blocker)\w*\b/u,
  /\binterface\s+\w*(?:Lifecycle|Phase|Status|Verdict|Readiness|Blocker)\w*\b/u,
  /\b(?:readiness|verdict|blocker)\w*\s*\(/iu,
] as const;

export const taskPhaseVocabularyPattern = /\[\s*["']research["']\s*,\s*["']design["']\s*,\s*["']decision["']\s*,\s*["']implementation["']\s*,\s*["']review["']\s*,\s*["']rework["']\s*,\s*["']close["']\s*\]/u;

export const taskStatusVocabularyPattern = /\[\s*["']assigned["']\s*,\s*["']blocked["']\s*,\s*["']completed["']\s*,\s*["']created["']\s*,\s*["']failed["']\s*,\s*["']in_progress["']\s*,\s*["']rework["']\s*\]/u;

export const rootTestsDir = "tests";
export const forbiddenRootTestsDirectories = ["tests/proofs"] as const;
export const rootTestsSourceLikeExtensions = [
  ".bash",
  ".cjs",
  ".js",
  ".mjs",
  ".py",
  ".sh",
  ".ts",
  ".tsx",
] as const;
export const rootTestsAllowedTestFilePattern = /(?:^|\/)[^/]+\.(?:spec|test)\.(?:cjs|js|mjs|ts|tsx)$/u;
