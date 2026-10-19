import { existsSync } from "node:fs";
import { join } from "node:path";
import { rootDir } from "../shared/paths";
import {
  retiredMemoryToolsInternalFiles,
  retiredScriptBoundaryGuardInternalFiles,
} from "./legacy-layout-policy";
import type { Finding } from "./types";

export function checkScriptBoundaryGuardInternalLayout(): Finding[] {
  const findings: Finding[] = [];
  for (const path of retiredScriptBoundaryGuardInternalFiles) {
    if (existsSync(join(rootDir, path))) {
      findings.push({
        path,
        message: "script-boundary guard implementation must stay under src/script-inventory/, src/package-boundaries/, or src/shared/",
      });
    }
  }
  return findings;
}

export function checkMemoryToolsInternalLayout(): Finding[] {
  const findings: Finding[] = [];
  for (const path of retiredMemoryToolsInternalFiles) {
    if (existsSync(join(rootDir, path))) {
      findings.push({
        path,
        message: "memory-tools implementation must stay under src/capture/, src/compression/, src/worker/, or src/shared/",
      });
    }
  }
  return findings;
}
