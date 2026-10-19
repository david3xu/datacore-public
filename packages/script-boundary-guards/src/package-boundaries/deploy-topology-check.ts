import {
  deployTopologyScanRoots,
  forbiddenDeployTopologyPatterns,
} from "./deploy-topology-policy";
import { read, walkSourceFiles } from "./check-support";
import type { Finding } from "./types";

export function checkDeployTopologyBoundaries(): Finding[] {
  const findings: Finding[] = [];

  for (const root of deployTopologyScanRoots) {
    for (const path of walkSourceFiles(root)) {
      const content = read(path);
      for (const { pattern, message } of forbiddenDeployTopologyPatterns) {
        if (pattern.test(content)) {
          findings.push({ path, message });
        }
      }
    }
  }

  return findings;
}
