import {
  forbiddenRuntimeClientDuplicationPatterns,
  runtimeClientAllowedContractFiles,
  runtimeClientAllowedFetchFiles,
  runtimeClientFacadeRules,
  runtimeClientServiceSourceRoots,
} from "./runtime-client-policy";
import { read, walkSourceFiles } from "./check-support";
import type { Finding } from "./types";

export function checkRuntimeClientBoundaries(): Finding[] {
  const findings: Finding[] = [];

  for (const rule of runtimeClientFacadeRules) {
    const content = read(rule.path);
    if (!content.includes(rule.requiredImport)) {
      findings.push({
        path: rule.path,
        message: `Runtime client facade must delegate to ${rule.requiredImport}`,
      });
    }
    if (content.includes("fetch(")) {
      findings.push({
        path: rule.path,
        message: "Runtime client facade must not duplicate HTTP transport fetch logic",
      });
    }
    if (content.includes("@datacore/runtime-contracts") || content.includes("/api/v1")) {
      findings.push({
        path: rule.path,
        message: "Runtime client facade must not duplicate Runtime contract/path ownership",
      });
    }
  }

  for (const root of runtimeClientServiceSourceRoots) {
    for (const path of walkSourceFiles(root)) {
      const content = read(path);
      for (const { pattern, message } of forbiddenRuntimeClientDuplicationPatterns) {
        if (pattern === "@datacore/runtime-contracts" && runtimeClientAllowedContractFiles.has(path)) {
          continue;
        }
        if (content.includes(pattern)) {
          findings.push({ path, message: `${message}; found ${pattern}` });
        }
      }
      if (!runtimeClientAllowedFetchFiles.has(path) && content.includes("fetch(")) {
        findings.push({
          path,
          message: "Runtime HTTP calls must go through packages/runtime-client; service-local fetch is only allowed for provider egress",
        });
      }
    }
  }

  return findings;
}
