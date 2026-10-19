import { existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { toPosixPath } from "@datacore/workspace-tooling/paths";
import {
  markdownLinks,
  readText,
  resolveTarget,
  scanMarkdownFiles,
  IGNORED_REPOSITORY_DIRECTORIES,
} from "./authority-files.ts";

export const indexOrphanAllowlist: readonly RegExp[] = [
  /^AGENTS\.md$/,
  /^CLAUDE\.md$/,
  /^README\.md$/,
  /^plan\.md$/,
  /^CHANGELOG\.md$/,
  /^\.github\/copilot-instructions\.md$/,
  /^\.github\/pull_request_template\.md$/,
  /^docs\/documentation-map\.md$/,
  /^docs\/decisions\/\d{4}-.*\.md$/,
  /^docs\/decisions\/README\.md$/,
  /^docs\/archive\//,
  /^docs\/audits\//,
  /^docs\/working-notes\//,
  /^docs\/project-brief\//,
  /^services\/AGENTS\.md$/,
  /^services\/README\.md$/,
  /^ops\//,
  /^packages\/[^/]+\/contracts\/README\.md$/,
  /^services\/[^/]+\/src\//,
  /^services\/runtime\/tests\//,
  /^services\/runtime\/examples\//,
  /^services\/[^/]+\/AGENTS\.md$/,
  /^services\/[^/]+\/CLAUDE\.md$/,
  /^services\/[^/]+\/README\.md$/,
  /^services\/[^/]+\/plan\.md$/,
  /^services\/[^/]+\/CHANGELOG\.md$/,
  /^services\/[^/]+\/EULA\.md$/,
  /^services\/[^/]+\/PRIVACY\.md$/,
  /^services\/[^/]+\/SECURITY\.md$/,
  /^services\/[^/]+\/docs\/decisions\/README\.md$/,
  /^services\/[^/]+\/docs\/decisions\/\d{4}-.*\.md$/,
  /^services\/runtime\/RELEASES\//,
  /^packages\/[^/]+\/README\.md$/,
  /^proofs\/.*\.md$/,
  /^tests\/.*\.md$/,
  /^deploy\/.*\.md$/,
];

export type DocsAuditBrokenLink = {
  from: string;
  target: string;
};

export type DocsAuditReport = {
  brokenLinks: DocsAuditBrokenLink[];
  orphansNotInIndex: string[];
  activeIndexableCount: number;
  indexedCount: number;
  coveragePercent: number;
};

export function collectMarkdownFiles(root: string): string[] {
  return scanMarkdownFiles(root, {
    recursive: true,
    onlyFiles: true,
    ignoredDirectoryNames: IGNORED_REPOSITORY_DIRECTORIES,
  }).map((path) => toRepoRelative(root, path));
}

export function isArchivedDoc(relPath: string): boolean {
  return relPath.startsWith("docs/archive/");
}

/**
 * Personal research material that lives in the repo but is not product
 * documentation. It is deliberately absent from documentation-map.md, so auditing
 * it only ever reports orphans and drafting links that were never meant to resolve.
 */
export function isResearchDoc(relPath: string): boolean {
  // docs/prep-cv/ is the same kind of material: personal interview and CV
  // preparation kept in the repo, not product documentation.
  return relPath.startsWith("docs/phd-research/") || relPath.startsWith("docs/prep-cv/");
}

export function isActiveDoc(relPath: string): boolean {
  if (isArchivedDoc(relPath)) return false;
  if (relPath.startsWith("docs/audits/")) return false;
  if (isResearchDoc(relPath)) return false;
  return true;
}

export function isAllowlistedFromIndex(relPath: string): boolean {
  return indexOrphanAllowlist.some((pattern) => pattern.test(relPath));
}

function toRepoRelative(root: string, absPath: string): string {
  return toPosixPath(relative(root, absPath));
}

function targetExists(resolved: string): boolean {
  if (existsSync(resolved)) return true;
  if (!resolved.endsWith(".md") && existsSync(`${resolved}.md`)) return true;
  return false;
}

function resolveMapBacktickRef(root: string, ref: string): string | undefined {
  const clean = ref.trim().split("#", 1)[0];
  if (!clean || clean.startsWith("http://") || clean.startsWith("https://")) return undefined;
  if (clean.startsWith("/")) return clean.split(":", 1)[0];
  return resolve(root, clean);
}

function addIndexedMarkdownPath(root: string, indexed: Set<string>, absPath: string): void {
  const rel = toRepoRelative(root, absPath);
  if (!rel.endsWith(".md")) return;
  if (existsSync(absPath)) indexed.add(rel);
}

export function extractIndexedPaths(root: string): Set<string> {
  const mapPath = join(root, "docs/documentation-map.md");
  const indexed = new Set<string>(["docs/documentation-map.md"]);
  if (!existsSync(mapPath)) return indexed;

  const text = readText(mapPath);
  for (const target of markdownLinks(text)) {
    const resolved = resolveTarget(mapPath, target);
    if (resolved) addIndexedMarkdownPath(root, indexed, resolved);
  }

  for (const match of text.matchAll(/`([^`]+)`/g)) {
    for (const part of match[1].split(",").map((segment) => segment.trim())) {
      if (!part.endsWith(".md")) continue;
      const resolved = resolveMapBacktickRef(root, part);
      if (resolved) addIndexedMarkdownPath(root, indexed, resolved);
    }
  }

  return indexed;
}

export function auditDocumentation(root: string): DocsAuditReport {
  const resolvedRoot = resolve(root);
  const activeFiles = collectMarkdownFiles(resolvedRoot).filter(isActiveDoc);
  const indexed = extractIndexedPaths(resolvedRoot);

  const brokenLinks: DocsAuditBrokenLink[] = [];
  for (const rel of activeFiles) {
    const abs = join(resolvedRoot, rel);
    for (const target of markdownLinks(readText(abs))) {
      const resolved = resolveTarget(abs, target);
      if (!resolved) continue;
      if (!targetExists(resolved)) brokenLinks.push({ from: rel, target });
    }
  }

  let activeIndexableCount = 0;
  let indexedCount = 0;
  const orphansNotInIndex: string[] = [];
  for (const rel of activeFiles) {
    if (isAllowlistedFromIndex(rel)) continue;
    activeIndexableCount += 1;
    if (indexed.has(rel)) indexedCount += 1;
    else orphansNotInIndex.push(rel);
  }
  orphansNotInIndex.sort();
  const coveragePercent =
    activeIndexableCount === 0 ? 100 : Math.round((indexedCount / activeIndexableCount) * 1000) / 10;

  return {
    brokenLinks,
    orphansNotInIndex,
    activeIndexableCount,
    indexedCount,
    coveragePercent,
  };
}

export function formatDocsAuditReport(report: DocsAuditReport): string {
  const lines = [
    `docs-audit: broken_links=${report.brokenLinks.length} orphans_not_in_index=${report.orphansNotInIndex.length} index_coverage=${report.coveragePercent}% (${report.indexedCount}/${report.activeIndexableCount})`,
  ];
  if (report.brokenLinks.length > 0) {
    lines.push("Broken links (active docs):");
    for (const { from, target } of report.brokenLinks) {
      lines.push(` - ${from}: ${target}`);
    }
  }
  return lines.join("\n");
}

export function docsAuditMain(argv: readonly string[] = process.argv.slice(2)): number {
  const strictIndex = argv.includes("--strict-index");
  const rootArg = argv.find((arg) => !arg.startsWith("--"));
  const report = auditDocumentation(rootArg ?? process.cwd());
  console.log(formatDocsAuditReport(report));

  if (report.brokenLinks.length > 0) {
    console.error("docs-audit: FAILED — broken links in active docs");
    return 1;
  }

  if (strictIndex && report.orphansNotInIndex.length > 0) {
    console.error("docs-audit: FAILED — indexable docs not linked from documentation-map.md");
    for (const orphan of report.orphansNotInIndex) console.error(` - ${orphan}`);
    return 1;
  }

  if (report.orphansNotInIndex.length > 0) {
    console.warn(
      `docs-audit: ${report.orphansNotInIndex.length} indexable docs not linked from documentation-map.md (use --strict-index after index rebuild)`,
    );
  }

  return 0;
}
