#!/usr/bin/env bun
/**
 * G7: append-latency instrument (docs/archive/architecture/azure-hybrid-deployment-plan.md,
 * Phase 1 and Phase 2). Measures real event-append round-trip latency against
 * --runtime-url: min/median/p95/max over N real POST /api/v1/events writes.
 *
 * Record the local baseline first, then the target number, per the plan -- the
 * delta is the answer. Never point this at a Runtime instance backed by a live
 * production event store; every append here is a real write. Point it at a
 * disposable or restored copy, the same discipline G6's own verification used.
 *
 * The default pass/no-go thresholds (see args.ts) are calibrated for the
 * co-located steady state -- Runtime and Postgres in the same region, Phase 2
 * onward. Phase 1's own measurement (local Runtime, hosted Postgres) crosses a
 * WAN link that Phase 2 removes; a Phase 1 run against these defaults will
 * correctly report no-go for a configuration nothing intends to run
 * permanently. For Phase 1, run with --pass-under-ms "" --nogo-at-ms "" (or
 * the matching env vars) to record without a verdict, or read the number
 * against the round-trip-amplification finding in the plan doc instead of the
 * threshold. Getting this wrong once already produced a misleading verdict in
 * the plan (corrected 2026-08-10) -- the instrument was right, the applied
 * threshold was scoped to the wrong topology.
 */
import { measureOneAppend } from "./append";
import { parseOptions } from "./args";
import { computeLatencyStats } from "./stats";
import type { ProofOptions } from "./types";
import { classifyLatencyVerdict } from "./verdict";

function formatMs(value: number): string {
  return `${value.toFixed(2)}ms`;
}

export async function runProof(options: ProofOptions): Promise<number> {
  const samples: number[] = [];
  for (let i = 0; i < options.sampleCount; i += 1) {
    const elapsedMs = await measureOneAppend(options.runtimeUrl, options.token, options.source, options.project);
    samples.push(elapsedMs);
  }

  const stats = computeLatencyStats(samples);
  console.log(
    `[INFO] samples=${stats.count} min=${formatMs(stats.minMs)} median=${formatMs(stats.medianMs)} ` +
      `p95=${formatMs(stats.p95Ms)} max=${formatMs(stats.maxMs)}`,
  );

  const verdict = classifyLatencyVerdict(stats.p95Ms, options);
  switch (verdict) {
    case "no-threshold-configured":
      console.log("[INFO] no threshold configured; reporting only.");
      return 0;
    case "pass":
      console.log(`[PASS] p95 ${formatMs(stats.p95Ms)} is under the ${options.passUnderMs}ms pass threshold.`);
      return 0;
    case "warn":
      console.log(
        `[WARN] p95 ${formatMs(stats.p95Ms)} is between the ${options.passUnderMs}ms pass and ` +
          `${options.noGoAtMs}ms no-go thresholds. This needs a recorded decision, not an automatic pass.`,
      );
      return 0;
    case "no-go":
      console.error(
        `[FAIL] p95 ${formatMs(stats.p95Ms)} is at or above the ${options.noGoAtMs}ms no-go threshold.`,
      );
      return 1;
  }
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  try {
    const options = parseOptions(argv);
    return await runProof(options);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) {
  process.exit(await main());
}
