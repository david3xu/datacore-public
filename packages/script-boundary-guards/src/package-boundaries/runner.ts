import { runBoundaryChecks } from "./check-suite";
import {
  forbiddenMemoryHelperImplementationPatterns,
  LOCAL_EDITION_MEMORY_HELPER_PATHS,
  rootWrapperDelegationRules,
} from "./wrapper-delegation-rules";
import type { Finding } from "./types";
import { checkPackageExists, checkRule } from "./validate";

const workerRuntimeWrapperPaths = [
  "deploy/workers/compose/complete-task.sh",
  "deploy/workers/ai-team/dispatch-via-host-bridge.sh",
  "deploy/workers/ai-team/codex-resume-worker.sh",
] as const;

export function checkPackageBoundaries(): Finding[] {
  const findings: Finding[] = [];
  checkPackageExists("packages/operator-diagnostics", "@datacore/operator-diagnostics", findings);
  checkPackageExists("packages/memory-tools", "@datacore/memory-tools", findings);
  checkPackageExists("packages/script-boundary-guards", "@datacore/script-boundary-guards", findings);
  checkPackageExists("packages/worker-runtime", "@datacore/worker-runtime", findings);

  for (const [path, rule] of Object.entries(rootWrapperDelegationRules)) {
    checkRule(path, rule, findings);
  }

  for (const path of LOCAL_EDITION_MEMORY_HELPER_PATHS) {
    checkRule(path, {
      description: "local-edition memory support helper delegates stable memory primitives to memory-tools",
      requiredImport: "@datacore/memory-tools",
      forbidden: forbiddenMemoryHelperImplementationPatterns,
    }, findings);
  }

  for (const path of workerRuntimeWrapperPaths) {
    checkRule(path, {
      description: "worker runtime wrappers delegate runtime task/event writes to worker-runtime package",
      requiredImport: "@datacore/worker-runtime",
      forbidden: [/@datacore\/operator-diagnostics\/worker-runtime/u],
    }, findings);
  }

  findings.push(...runBoundaryChecks());

  return findings;
}
