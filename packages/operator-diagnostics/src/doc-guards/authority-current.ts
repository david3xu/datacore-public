import { existsSync } from "node:fs";
import { join } from "node:path";
import { markdownLinks, readText, resolveTarget } from "./authority-files";
import {
  activeAuthorityDocs,
  docsRequiringLastUpdated,
  forbiddenPhrases,
  forbiddenSplitRepoRefs,
  keyDocs,
  lastUpdatedPattern,
  retiredSharedContractPath,
  requiredPatterns,
} from "./authority-policy";

export function checkKeyDocs(resolvedRoot: string): string[] {
  const errors: string[] = [];
  for (const rel of keyDocs) {
    const path = join(resolvedRoot, rel);
    if (!existsSync(path)) {
      errors.push(`${rel}: file is missing.`);
      continue;
    }
    const text = readText(path);
    if (docsRequiringLastUpdated.has(rel) && !lastUpdatedPattern.test(text)) errors.push(`${rel}: missing 'Last updated: YYYY-MM-DD' header.`);
    const lowered = text.toLowerCase();
    for (const [phrase, message] of Object.entries(forbiddenPhrases)) {
      if (lowered.includes(phrase)) errors.push(`${rel}: ${message}`);
    }
    if (rel !== "README.md") {
      for (const splitName of forbiddenSplitRepoRefs) {
        if (text.includes(splitName)) errors.push(`${rel}: stale split-repo reference '${splitName}' in a current-authority doc.`);
      }
    }
    if (activeAuthorityDocs.includes(rel) && text.includes(retiredSharedContractPath)) {
      errors.push(`${rel}: active authority docs must not present '${retiredSharedContractPath}' as a live contract authority.`);
    }
    for (const pattern of requiredPatterns[rel] ?? []) {
      if (!pattern.test(text)) errors.push(`${rel}: required wording missing: /${pattern.source}/`);
    }
    for (const target of markdownLinks(text)) {
      const resolved = resolveTarget(path, target);
      if (resolved && !existsSync(resolved)) errors.push(`${rel}: broken local link target '${target}'`);
    }
  }
  return errors;
}
