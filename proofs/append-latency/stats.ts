import type { LatencyStats } from "./types";

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 1) return sorted[0]!;
  const index = p * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower]!;
  const weight = index - lower;
  return sorted[lower]! * (1 - weight) + sorted[upper]! * weight;
}

export function computeLatencyStats(samplesMs: readonly number[]): LatencyStats {
  if (samplesMs.length === 0) {
    throw new Error("computeLatencyStats requires at least one sample");
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  return {
    count: sorted.length,
    maxMs: sorted[sorted.length - 1]!,
    medianMs: percentile(sorted, 0.5),
    minMs: sorted[0]!,
    p95Ms: percentile(sorted, 0.95),
  };
}
