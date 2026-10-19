#!/usr/bin/env bun
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { parseOptionValues } from "../../cli-args.ts";
import type { JsonObject } from "../../json.ts";
import { writeJson } from "../../json.ts";
import { utcNow } from "../../time.ts";
import type { Check } from "./checks";
import {
  checkClientReaudit,
  checkHumanApproval,
  checkLiveSnapshot,
  checkObservation,
  checkProductHealthBar,
  checkReadinessGate,
  checkRollbackStatement,
} from "./checks";
import { summaryMarkdown } from "./report";

export interface PreflightOptions {
  readonly root: string;
  readonly outDir: string;
  readonly approvedBy?: string;
  readonly approvalRecord?: string;
  readonly rollbackStatement?: string;
  readonly allowBlocked: boolean;
}

function parsePreflightArgs(argv: readonly string[]): { values: Record<string, string>; allowBlocked: boolean } {
  return {
    values: parseOptionValues(argv.filter((arg) => arg !== "--allow-blocked")),
    allowBlocked: argv.includes("--allow-blocked"),
  };
}

export function runPreflight(options: PreflightOptions): { verdict: "ready" | "blocked"; summaryPath: string; markdownPath: string; summary: JsonObject } {
  const checks: Check[] = [
    checkLiveSnapshot(options.root),
    checkObservation(options.root),
    checkProductHealthBar(options.root),
    checkClientReaudit(options.root),
    checkReadinessGate(options.root),
    checkRollbackStatement(options.rollbackStatement),
    checkHumanApproval(options.root, options.approvedBy, options.approvalRecord),
  ];
  const verdict = checks.every((check) => check.status === "pass") ? "ready" : "blocked";
  const summary: JsonObject = {
    generated_at: utcNow(),
    task_id: "DCP-READY1-5",
    verdict,
    non_mutating: true,
    checks,
  };
  mkdirSync(options.outDir, { recursive: true });
  const summaryPath = join(options.outDir, "summary.json");
  const markdownPath = join(options.outDir, "summary.md");
  writeJson(summaryPath, summary);
  writeFileSync(markdownPath, summaryMarkdown(summary), "utf8");
  return { verdict, summaryPath, markdownPath, summary };
}

export function parsePreflightOptions(argv: readonly string[]): PreflightOptions {
  const parsed = parsePreflightArgs(argv);
  const root = parsed.values["--platform-root"] ?? process.env.DATACORE_PLATFORM_ROOT ?? process.cwd();
  return {
    root,
    outDir: parsed.values["--out-dir"] ?? join(root, ".tmp", "ready1-disable-live-preflight"),
    approvedBy: parsed.values["--approved-by"],
    approvalRecord: parsed.values["--approval-record"],
    rollbackStatement: parsed.values["--rollback-statement"],
    allowBlocked: parsed.allowBlocked,
  };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const options = parsePreflightOptions(argv);
  const result = runPreflight(options);
  console.log(`ready1-disable-live-preflight: verdict=${result.verdict}`);
  console.log(` - ${result.summaryPath}`);
  console.log(` - ${result.markdownPath}`);
  return result.verdict === "ready" || options.allowBlocked ? 0 : 1;
}

if (import.meta.main) process.exit(main());
