import { existsSync } from "node:fs";
import { join } from "node:path";
import { readText } from "./authority-files";
import { activeAuthorityDocs } from "./authority-policy";

export function checkMachineSpecificPaths(resolvedRoot: string): string[] {
  const errors: string[] = [];
  for (const rel of activeAuthorityDocs) {
    const path = join(resolvedRoot, rel);
    if (!existsSync(path)) continue;
    const text = readText(path);
    const developerPrefix = ["~", "Developer"].join("/");
    const developerDocs = [developerPrefix, "docs", ""].join("/");
    const developerPlatform = [developerPrefix, "datacore-platform"].join("/");
    const homePlatform = process.env.HOME ? [process.env.HOME, "Developer", "datacore-platform"].join("/") : "";
    if (text.includes(developerDocs)) errors.push(`${rel}: active authority docs must not point to the developer docs home shortcut as a binding source; use repo-local authority files instead.`);
    if (text.includes(developerPlatform) || (homePlatform && text.includes(homePlatform))) {
      errors.push(`${rel}: active authority docs must not depend on machine-specific datacore-platform paths; use relative repo paths or /path/to/datacore-platform placeholders.`);
    }
  }
  return errors;
}
