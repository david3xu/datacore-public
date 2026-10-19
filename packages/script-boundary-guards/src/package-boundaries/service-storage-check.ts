import {
  allowedServiceFilesystemStorageFiles,
  forbiddenServiceDatabaseStoragePatterns,
  forbiddenServiceFilesystemStoragePattern,
  serviceLifecycleStorageSourceRoots,
} from "./service-storage-policy";
import { read, walkSourceFiles } from "./check-support";
import type { Finding } from "./types";

export function checkServiceLifecycleStorageBoundaries(): Finding[] {
  const findings: Finding[] = [];

  for (const root of serviceLifecycleStorageSourceRoots) {
    for (const path of walkSourceFiles(root)) {
      const content = read(path);
      for (const { pattern, message } of forbiddenServiceDatabaseStoragePatterns) {
        if (pattern.test(content)) {
          findings.push({ path, message });
        }
      }
      if (!allowedServiceFilesystemStorageFiles.has(path) && forbiddenServiceFilesystemStoragePattern.test(content)) {
        findings.push({
          path,
          message:
            "Coordinator/Gateway filesystem writes must not become local lifecycle/task truth stores; use Runtime or an explicit package-boundary exception",
        });
      }
    }
  }

  return findings;
}
