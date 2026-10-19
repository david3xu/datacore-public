import {
  activeAuthorityDocRoots,
  forbiddenWorkingNoteAuthorityReferences,
  independentlyGovernedDocRoots,
  nonAuthorityDocRoots,
  workingNoteStatus,
} from "./docs-authority-policy";
import { read, walkMarkdownFiles } from "./check-support";
import { isUnderAny } from "./file-scan";
import type { Finding } from "./types";

export function checkWorkingNotesAuthorityBoundaries(): Finding[] {
  const findings: Finding[] = [];

  for (const path of walkMarkdownFiles("docs/working-notes")) {
    const firstLines = read(path).split(/\r?\n/u).slice(0, 5).join("\n");
    if (!firstLines.includes(workingNoteStatus)) {
      findings.push({
        path,
        message: `working note must declare non-authoritative status with: ${workingNoteStatus}`,
      });
    }
  }

  for (const root of activeAuthorityDocRoots) {
    for (const path of walkMarkdownFiles(root)) {
      if (isUnderAny(path, nonAuthorityDocRoots)) {
        continue;
      }
      if (isUnderAny(path, independentlyGovernedDocRoots)) {
        continue;
      }
      const content = read(path);
      for (const reference of forbiddenWorkingNoteAuthorityReferences) {
        if (content.includes(reference)) {
          findings.push({
            path,
            message: `active authority docs must not route current truth to working notes; found ${reference}`,
          });
        }
      }
    }
  }

  return findings;
}
