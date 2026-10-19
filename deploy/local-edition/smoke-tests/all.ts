#!/usr/bin/env bun
//
// Smoke test runner — invokes every committed live smoke test in
// sequence, surfaces pass/fail, exits non-zero on any failure.
//
// Designed for the per-release ceremony: after install + symlink swap,
// before tagging, run this. If any smoke fails, the release isn't
// shipped. Committed counterpart of the ad-hoc /tmp/ scripts used
// during the cost-and-lifecycle arc (0.1.52→0.1.59).
//
// Env contract (passed through to individual smokes):
//   DATACORE_SMOKE_LEAN_BIN          absolute path to lean-azure wrapper
//   DATACORE_SMOKE_LEAN_USAGE_JSONL  path to llm-usage.jsonl
//
// Invocation:
//   bun deploy/local-edition/smoke-tests/all.ts
//
// No flags — operator picks what to run by env. No smoke is silently
// skipped; missing env surfaces as a clear failure with the name of
// the missing variable.

import { spawn } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

interface SmokeCase {
  name: string;
  script: string;
  // env vars this smoke needs the operator to have set; absence = skip
  // with a message (NOT silent skip).
  requiredEnv: readonly string[];
}

const here = dirname(fileURLToPath(import.meta.url));

const SMOKES: readonly SmokeCase[] = [
  {
    name: "T9 handoff round-trip",
    script: join(here, "t9-handoff-roundtrip.ts"),
    requiredEnv: ["DATACORE_SMOKE_LEAN_BIN", "DATACORE_SMOKE_LEAN_USAGE_JSONL"],
  },
  // Add new smoke entries here as P0-P6 ship.
];

async function runSmoke(smoke: SmokeCase): Promise<{ name: string; outcome: "pass" | "fail" | "skip"; reason?: string }> {
  // Required-env check
  const missing = smoke.requiredEnv.filter((k) => !process.env[k] || process.env[k]!.length === 0);
  if (missing.length > 0) {
    return {
      name: smoke.name,
      outcome: "skip",
      reason: `missing required env: ${missing.join(", ")}`,
    };
  }
  return new Promise((resolveSmoke) => {
    const start = Date.now();
    const child = spawn("bun", [smoke.script], {
      env: process.env,
      stdio: ["ignore", "inherit", "inherit"],
    });
    child.on("exit", (code) => {
      const dur = ((Date.now() - start) / 1000).toFixed(1);
      if (code === 0) {
        resolveSmoke({ name: smoke.name, outcome: "pass", reason: `${dur}s` });
      } else {
        resolveSmoke({ name: smoke.name, outcome: "fail", reason: `exit ${code} after ${dur}s` });
      }
    });
  });
}

console.log("═══════════════════════════════════════════════════════════");
console.log("  Datacore Local Edition — live smoke test suite");
console.log("═══════════════════════════════════════════════════════════");
console.log();

const results: Awaited<ReturnType<typeof runSmoke>>[] = [];
for (const smoke of SMOKES) {
  console.log(`▶ ${smoke.name}`);
  console.log("───────────────────────────────────────────────────────────");
  const result = await runSmoke(smoke);
  results.push(result);
  console.log();
}

console.log("═══════════════════════════════════════════════════════════");
console.log("  Smoke suite summary");
console.log("═══════════════════════════════════════════════════════════");
let passed = 0;
let failed = 0;
let skipped = 0;
for (const r of results) {
  const symbol = r.outcome === "pass" ? "✓" : r.outcome === "fail" ? "✗" : "○";
  const label = r.outcome.toUpperCase().padEnd(4);
  console.log(`  ${symbol} ${label}  ${r.name}${r.reason ? ` (${r.reason})` : ""}`);
  if (r.outcome === "pass") passed += 1;
  else if (r.outcome === "fail") failed += 1;
  else skipped += 1;
}
console.log();
console.log(`  ${passed} passed, ${failed} failed, ${skipped} skipped`);

if (failed > 0) {
  console.log();
  console.log("✗ smoke suite FAILED — do not tag release");
  process.exit(1);
}
if (skipped > 0 && passed === 0) {
  console.log();
  console.log("⚠ all smokes skipped — set the required envs and re-run");
  process.exit(2);
}
console.log();
console.log("✓ smoke suite PASSED");
process.exit(0);
