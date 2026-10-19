import {
  sharedSourceImportPatterns,
  sharedSourceScanRoots,
  skippedSharedSourceGuardFiles,
} from "./shared-source-policy";
import { read, walkSourceFiles } from "./check-support";
import type { Finding } from "./types";

export function checkNoSharedSourceImports(): Finding[] {
  const findings: Finding[] = [];

  for (const root of sharedSourceScanRoots) {
    for (const path of walkSourceFiles(root)) {
      if (skippedSharedSourceGuardFiles.has(path)) {
        continue;
      }

      const content = read(path);
      for (const pattern of sharedSourceImportPatterns) {
        if (content.includes(pattern)) {
          findings.push({
            path,
            message: `shared implementation must be package-backed; found ${pattern}`,
          });
        }
      }
    }
  }

  return findings;
}
