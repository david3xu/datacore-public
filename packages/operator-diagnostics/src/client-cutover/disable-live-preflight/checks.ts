import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

import { arrayOrEmpty } from "../../json.ts";
import { cutoverSummaryPaths, summarizeCutover } from "../cutover-summary.ts";

export interface Check {
  readonly name: string;
  readonly status: "pass" | "fail";
  readonly message: string;
  readonly evidence: readonly string[];
}

function rel(path: string, root: string): string {
  const resolvedRoot = resolve(root);
  const resolvedPath = resolve(path);
  const relPath = relative(resolvedRoot, resolvedPath);
  return relPath && !relPath.startsWith("..") && !isAbsolute(relPath) ? relPath : path;
}

function readTextIfPresent(path: string): string {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

function latestTarget(path: string): string | undefined {
  const target = readTextIfPresent(path).trim();
  return target || undefined;
}

export function checkLiveSnapshot(root: string): Check {
  const docPath = join(root, "docs", "operations", "dcp-ready1-live-fallback-snapshot.md");
  const latestPath = join(root, ".tmp", "ready1-live-snapshot", "LATEST");
  const target = latestTarget(latestPath);
  const manifestPath = target ? join(target, "manifest.json") : undefined;
  const rollbackPath = target ? join(target, "ROLLBACK.md") : undefined;
  const evidence = [rel(docPath, root), rel(latestPath, root)];
  if (manifestPath) evidence.push(rel(manifestPath, root));
  if (rollbackPath) evidence.push(rel(rollbackPath, root));
  if (readTextIfPresent(docPath).includes("`DCP-READY1-1` is complete") && Boolean(manifestPath && existsSync(manifestPath)) && Boolean(rollbackPath && existsSync(rollbackPath))) {
    return { name: "rollback snapshot", status: "pass", message: "fallback snapshot manifest and rollback guide exist", evidence };
  }
  return { name: "rollback snapshot", status: "fail", message: "fallback snapshot evidence is missing or not marked complete", evidence };
}

export function checkObservation(root: string): Check {
  const docPath = join(root, "docs", "operations", "dcp-ready1-parallel-observation.md");
  const latestPath = join(root, ".tmp", "ready1-observation", "LATEST");
  const target = latestTarget(latestPath);
  const docText = readTextIfPresent(docPath);
  const evidence = [rel(docPath, root), rel(latestPath, root)];
  if (target) evidence.push(rel(target, root));
  const markers = ["Verdict: `complete`", "Old live status hash stable: `True`", "`DCP-READY1-2` is complete"];
  if (markers.every((marker) => docText.includes(marker)) && Boolean(target && existsSync(target))) {
    return { name: "parallel observation", status: "pass", message: "observation window is recorded complete and fallback status stayed stable", evidence };
  }
  return { name: "parallel observation", status: "fail", message: "observation evidence is missing, incomplete, or fallback stability is not recorded", evidence };
}

export function checkProductHealthBar(root: string): Check {
  const docPath = join(root, "docs", "operations", "dcp-ready1-product-health-bar.md");
  const docText = readTextIfPresent(docPath);
  const evidence = [rel(docPath, root)];
  const markers = ["Quick lane: `ready`", "Artifact lane: `ready`", "Local Edition lane: `ready`", "`DCP-READY1-3` is complete"];
  if (markers.every((marker) => docText.includes(marker))) {
    return { name: "product health bar", status: "pass", message: "quick, artifact, and Local Edition lanes are recorded ready", evidence };
  }
  return { name: "product health bar", status: "fail", message: "product-health bar is not recorded ready for all required lanes", evidence };
}

export function checkClientReaudit(root: string): Check {
  const docPath = join(root, "docs", "operations", "dcp-ready1-live-client-reaudit.md");
  const summaryPath = cutoverSummaryPaths(root).clientReaudit;
  const summary = summarizeCutover(summaryPath);
  const docText = readTextIfPresent(docPath);
  const evidence = [rel(docPath, root), rel(summaryPath, root)];
  const docOk = docText.includes("Status: `ok`") && docText.includes("`DCP-READY1-4` is complete");
  const blockedClients = arrayOrEmpty(summary.blocked_clients);
  const missingClients = arrayOrEmpty(summary.missing_clients);
  if (docOk && summary.status === "ok" && blockedClients.length === 0 && missingClients.length === 0) {
    return { name: "live client re-audit", status: "pass", message: "all audited front-door clients are green", evidence };
  }
  return { name: "live client re-audit", status: "fail", message: "client re-audit is missing, stale, blocked, or incomplete", evidence };
}

export function readinessVerdict(text: string): string {
  return text.match(/## Current Verdict\s+\*\*`([^`]+)`\*\*/m)?.[1] ?? "unknown";
}

export function checkReadinessGate(root: string): Check {
  const docPath = join(root, "docs", "operations", "live-datacore-cutover-readiness.md");
  const verdict = readinessVerdict(readTextIfPresent(docPath));
  if (verdict === "ready") {
    return { name: "cutover readiness verdict", status: "pass", message: "final readiness truth surface says ready", evidence: [rel(docPath, root)] };
  }
  return { name: "cutover readiness verdict", status: "fail", message: `final readiness truth surface still says ${verdict}`, evidence: [rel(docPath, root)] };
}

export function checkRollbackStatement(statement?: string): Check {
  const evidence = statement ? ["operator supplied --rollback-statement"] : [];
  if (statement && statement.trim().length >= 24) return { name: "rollback statement", status: "pass", message: statement.trim(), evidence };
  return { name: "rollback statement", status: "fail", message: "operator has not supplied a one-sentence rollback path", evidence };
}

export function checkHumanApproval(root: string, approvedBy?: string, approvalRecord?: string): Check {
  const evidence: string[] = [];
  if (approvalRecord) evidence.push(rel(approvalRecord, root));
  if (approvedBy) evidence.push(`approved_by:${approvedBy}`);
  if (approvalRecord && existsSync(approvalRecord)) return { name: "human approval", status: "pass", message: "approval record exists", evidence };
  if (approvedBy) return { name: "human approval", status: "pass", message: `approval supplied by ${approvedBy}`, evidence };
  return { name: "human approval", status: "fail", message: "explicit human approval for DCP-READY1-5 is missing", evidence };
}
