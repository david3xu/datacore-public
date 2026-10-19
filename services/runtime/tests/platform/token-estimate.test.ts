import { describe, expect, test } from "bun:test";

import { CHARS_PER_TOKEN, estimateTokens } from "../../src/platform/contracts/token-estimate.ts";

describe("token-estimate", () => {
  test("CHARS_PER_TOKEN is the published constant", () => {
    expect(CHARS_PER_TOKEN).toBe(4);
  });

  test("estimateTokens returns 0 for the empty string", () => {
    expect(estimateTokens("")).toBe(0);
  });

  test("estimateTokens rounds up under the chars-per-token boundary", () => {
    // 1 char and 4 chars both round up to 1 token; 5 chars crosses to 2.
    expect(estimateTokens("a")).toBe(1);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
  });

  test("estimateTokens is monotonic non-decreasing in text length", () => {
    let prev = estimateTokens("");
    for (let i = 1; i <= 100; i += 1) {
      const current = estimateTokens("x".repeat(i));
      expect(current).toBeGreaterThanOrEqual(prev);
      prev = current;
    }
  });

  test("estimateTokens result matches the published CHARS_PER_TOKEN ratio", () => {
    // The estimator must not silently drift from the constant: any caller
    // that reads CHARS_PER_TOKEN to size its own budget will divide by 4 and
    // expect to land on the same boundary the estimator uses.
    const text = "x".repeat(CHARS_PER_TOKEN * 17);
    expect(estimateTokens(text)).toBe(17);
  });

  test("estimateTokens handles unicode strings without throwing", () => {
    // String.length counts UTF-16 code units, which the heuristic accepts
    // as-is — this test pins that behavior so a future contributor cannot
    // silently switch to grapheme counting without an explicit decision.
    const text = "✓ briefing redacted • ✓ rotated • ✓ committed";
    expect(estimateTokens(text)).toBeGreaterThan(0);
    expect(estimateTokens(text)).toBe(Math.ceil(text.length / CHARS_PER_TOKEN));
  });
});
