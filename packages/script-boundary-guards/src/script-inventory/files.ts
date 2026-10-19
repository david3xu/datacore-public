import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { walkFiles } from "@datacore/platform-test-support";
import { rootDir, scriptsDir } from "../shared/paths";

export interface PythonUsageFinding {
  readonly line: number;
  readonly path: string;
  readonly reason: "embedded-python-heredoc" | "python3";
  readonly snippet: string;
}

export function rootScriptFiles(): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(scriptsDir, { withFileTypes: true })) {
    if (entry.isFile() && !entry.name.startsWith(".") && /\.(sh|py)$/.test(entry.name)) {
      files.push(entry.name);
    }
  }
  return files.sort();
}

export function scriptsTypeScriptFiles(): string[] {
  return walkFiles(scriptsDir, { include: (absolutePath) => absolutePath.endsWith(".ts") })
    .map((absolutePath) => relative(scriptsDir, absolutePath))
    .sort();
}


export function activeScriptProofFiles(): string[] {
  const roots = [
    scriptsDir,
    join(rootDir, "proofs"),
    join(rootDir, "services", "runtime", "scripts"),
    join(rootDir, "services", "coordinator", "scripts"),
    join(rootDir, "services", "gateway", "scripts"),
  ];
  const files: string[] = [];
  for (const root of roots) {
    for (const absolutePath of walkFiles(root, { include: (path) => /\.(bash|sh)$/.test(path) })) {
      files.push(relative(rootDir, absolutePath));
    }
  }
  return files.sort();
}

function appendPythonUsageFindings(findings: PythonUsageFinding[], path: string, text: string): void {
  const lines = text.split(/\r?\n/u);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (/(^|[^\w.-])python3([^\w.-]|$)/u.test(line)) {
      findings.push({ line: index + 1, path, reason: "python3", snippet: line.trim() });
    }
    if (/<<-?\s*['"]?PY['"]?/u.test(line)) {
      findings.push({ line: index + 1, path, reason: "embedded-python-heredoc", snippet: line.trim() });
    }
  }
}

export function findPythonUsageInText(path: string, text: string): PythonUsageFinding[] {
  const findings: PythonUsageFinding[] = [];
  appendPythonUsageFindings(findings, path, text);
  return findings;
}

export function checkActivePythonUsage(files: readonly string[] = activeScriptProofFiles()): PythonUsageFinding[] {
  const findings: PythonUsageFinding[] = [];
  for (const path of files) {
    appendPythonUsageFindings(findings, path, readFileSync(join(rootDir, path), "utf8"));
  }
  return findings;
}
