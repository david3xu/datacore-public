import { describe, expect, test } from "bun:test";
import { computeLatencyStats } from "./stats";
import { classifyLatencyVerdict } from "./verdict";

describe("computeLatencyStats", () => {
  test("computes min, median, p95, max, count for an odd-length sample", () => {
    const stats = computeLatencyStats([10, 30, 20, 50, 40]);
    expect(stats.count).toBe(5);
    expect(stats.minMs).toBe(10);
    expect(stats.medianMs).toBe(30);
    expect(stats.maxMs).toBe(50);
    expect(stats.p95Ms).toBeCloseTo(48, 5);
  });

  test("handles a single sample", () => {
    const stats = computeLatencyStats([12.5]);
    expect(stats).toEqual({ count: 1, maxMs: 12.5, medianMs: 12.5, minMs: 12.5, p95Ms: 12.5 });
  });

  test("throws on an empty sample set rather than returning a fabricated stat", () => {
    expect(() => computeLatencyStats([])).toThrow();
  });

  test("is not sensitive to input order", () => {
    const a = computeLatencyStats([5, 1, 3, 2, 4]);
    const b = computeLatencyStats([1, 2, 3, 4, 5]);
    expect(a).toEqual(b);
  });
});

describe("classifyLatencyVerdict", () => {
  const thresholds = { noGoAtMs: 150, passUnderMs: 50 };

  test("passes clearly under the pass threshold", () => {
    expect(classifyLatencyVerdict(10, thresholds)).toBe("pass");
  });

  test("is a pass right up to the boundary, exclusive", () => {
    expect(classifyLatencyVerdict(49.99, thresholds)).toBe("pass");
    expect(classifyLatencyVerdict(50, thresholds)).not.toBe("pass");
  });

  test("warns in the band between the two thresholds", () => {
    expect(classifyLatencyVerdict(50, thresholds)).toBe("warn");
    expect(classifyLatencyVerdict(100, thresholds)).toBe("warn");
    expect(classifyLatencyVerdict(149.99, thresholds)).toBe("warn");
  });

  test("is no-go at and above the no-go threshold", () => {
    expect(classifyLatencyVerdict(150, thresholds)).toBe("no-go");
    expect(classifyLatencyVerdict(500, thresholds)).toBe("no-go");
  });

  test("reports no-threshold-configured when both bounds are null, regardless of measured value", () => {
    expect(classifyLatencyVerdict(9999, { noGoAtMs: null, passUnderMs: null })).toBe(
      "no-threshold-configured",
    );
  });
});
