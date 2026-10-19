import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { REPO, bullet, header, listDir, section } from "./shared.js";

// ─── Dead code ────────────────────────────────────────────────────────

/**
 * Static regex scan, no TS compiler needed. Two signals:
 *   - exports declared in src/ that no other file references by name
 *   - files under src/ that no import statement anywhere targets
 *
 * These heuristics can miss dynamic references and can count plain-text
 * mentions as references. If a legitimate entrypoint is reported, add it
 * to ENTRYPOINTS or expand the heuristic; do not weaken the check.
 */
export function scanDeadCode(): {
  readonly unusedExports: string[];
  readonly unusedFiles: string[];
} {
  const ENTRYPOINTS = new Set<string>([
    "src/index.ts",
    "scripts/audit.ts",
    "scripts/generate-contracts.ts",
    "scripts/build-customer-bundle.ts",
    "scripts/release-bar.ts",
    "scripts/upgrade-proof.ts",
    "scripts/rotate-proof.ts",
    "scripts/backup-restore-proof.ts",
    "scripts/observability-proof.ts",
    "scripts/operator-cli-proof.ts",
    "scripts/bootstrap-claude-code.ts",
    "scripts/claude-code-bootstrap-proof.ts",
    "scripts/import-legacy-snapshot.ts",
    "scripts/legacy-bridge.ts",
    "scripts/bridge-parity-check.ts",
    "scripts/bridge-soak-report.ts",
    "scripts/cutover-readiness.ts",
    "scripts/cutover-audit-set.ts",
    "scripts/repoint-runtime-mcp-clients.ts",
  ]);
  const SCAN_DIRS = ["src", "tests", "scripts"];

  function walkFiles(dir: string): string[] {
    const files: string[] = [];
    let entries: string[];
    try { entries = listDir(dir); } catch { return files; }
    for (const e of entries) {
      const rel = join(dir, e);
      const abs = join(REPO, rel);
      let isDir = false;
      try { isDir = statSync(abs).isDirectory(); } catch { continue; }
      if (isDir) files.push(...walkFiles(rel));
      else files.push(rel);
    }
    return files;
  }

  const tsFiles = SCAN_DIRS.flatMap(walkFiles).filter((file) =>
    file.endsWith(".ts"),
  );

  // Build (file, exported_name) pairs.
  const exportRe = /^export (?:async )?(?:function|const|class|interface|type|enum) (\w+)/gm;
  const fileSrc = new Map<string, string>();
  for (const f of tsFiles) fileSrc.set(f, readFileSync(join(REPO, f), "utf8"));

  type ExportEntry = { readonly file: string; readonly name: string };
  const exports: ExportEntry[] = [];
  for (const [f, src] of fileSrc) {
    for (const m of src.matchAll(exportRe)) exports.push({ file: f, name: m[1] });
  }

  // Reference search: any other .ts file mentions the symbol by name.
  // Also count contracts/*.json and docs/*.md references — generated
  // artifacts that mention a name still count as a reference.
  const extraText: string[] = [];
  for (const file of [...walkFiles("contracts"), ...walkFiles("docs")]) {
    if (!/\.(json|md|yaml|yml)$/.test(file)) continue;
    try { extraText.push(readFileSync(join(REPO, file), "utf8")); } catch {}
  }
  const extraJoined = extraText.join("\n");

  const unusedExports: string[] = [];
  for (const { file, name } of exports) {
    const word = new RegExp(`\\b${name}\\b`);
    let referenced = false;
    for (const [other, src] of fileSrc) {
      if (other === file) continue;
      if (word.test(src)) { referenced = true; break; }
    }
    if (!referenced && word.test(extraJoined)) referenced = true;
    if (!referenced) unusedExports.push(`${file}::${name}`);
  }

  // Unreachable files: file's stem appears in no import specifier anywhere.
  const importRe = /(?:import|export)[^"']*["']([^"']+)["']/g;
  const importedSpecs = new Set<string>();
  for (const src of fileSrc.values()) {
    for (const m of src.matchAll(importRe)) importedSpecs.add(m[1]);
  }
  const unusedFiles: string[] = [];
  for (const f of tsFiles) {
    if (ENTRYPOINTS.has(f)) continue;
    if (f.endsWith(".test.ts")) continue;
    const stem = f.split("/").pop()!.replace(/\.ts$/, "");
    const referenced = [...importedSpecs].some(
      (spec) =>
        spec.endsWith(`/${stem}`) ||
        spec.endsWith(`/${stem}.js`) ||
        spec.endsWith(`/${stem}.ts`),
    );
    if (!referenced) unusedFiles.push(f);
  }

  return { unusedExports, unusedFiles };
}

export function cmdDeadCode(): number {
  header("Dead code scan");
  const { unusedExports, unusedFiles } = scanDeadCode();

  section(`unused exports (${unusedExports.length})`);
  if (unusedExports.length === 0) bullet("(none)");
  else for (const u of unusedExports) bullet(u);

  section(`unreachable files (${unusedFiles.length})`);
  if (unusedFiles.length === 0) bullet("(none)");
  else for (const u of unusedFiles) bullet(u);

  console.log();
  return unusedExports.length === 0 && unusedFiles.length === 0 ? 0 : 1;
}
