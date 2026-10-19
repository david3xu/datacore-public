import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { rootDir } from "../shared/paths";
import { read as readRootFile } from "./check-support";
import type { FileContentRule } from "./rule-types";
import type { Finding } from "./types";

export function checkPackageExists(packagePath: string, packageName: string, findings: Finding[]): void {
  const manifestPath = join(rootDir, packagePath, "package.json");
  if (!existsSync(manifestPath)) {
    findings.push({ path: packagePath, message: `missing package manifest for ${packageName}` });
    return;
  }
  const payload = JSON.parse(readRootFile(join(packagePath, "package.json"))) as { name?: unknown };
  if (payload.name !== packageName) {
    findings.push({ path: relative(rootDir, manifestPath), message: `expected package name ${packageName}` });
  }
}

export function checkRule(path: string, rule: FileContentRule, findings: Finding[]): void {
  const content = readRootFile(path);
  const requiredText = rule.requiredText ?? rule.requiredImport;
  if (requiredText && !content.includes(requiredText)) {
    findings.push({ path, message: `${rule.description}: missing required reference to ${requiredText}` });
  }
  for (const pattern of rule.forbidden ?? []) {
    if (pattern.test(content)) {
      findings.push({ path, message: `${rule.description}: forbidden local implementation pattern ${pattern}` });
    }
  }
}
