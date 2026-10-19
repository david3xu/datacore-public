import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { checkPricingTablePreflight } from "../src/pricing-table-preflight.ts";

function tempTableFile(content: string): { path: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "pricing-table-preflight-test-"));
  const path = join(dir, "pricing-table.json");
  writeFileSync(path, content, "utf8");
  return { path, dir };
}

const VALID_TABLE = JSON.stringify({
  version: "v1",
  currency: "AUD",
  models: {
    "azure-gpt-5.4": { input_per_million: 1, cached_input_per_million: 0.5, output_per_million: 2 },
  },
});

describe("checkPricingTablePreflight (G3)", () => {
  test("fails when DATACORE_PRICING_TABLE_PATH is unset", () => {
    const result = checkPricingTablePreflight({});
    expect(result.ok).toBe(false);
    expect(result.currency).toBeNull();
    expect(result.error).toMatch(/DATACORE_PRICING_TABLE_PATH is not set/);
  });

  test("fails when DATACORE_PRICING_TABLE_PATH is set but empty", () => {
    const result = checkPricingTablePreflight({ DATACORE_PRICING_TABLE_PATH: "   " });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/DATACORE_PRICING_TABLE_PATH is not set/);
  });

  test("fails when the file does not exist", () => {
    const result = checkPricingTablePreflight({ DATACORE_PRICING_TABLE_PATH: "/nonexistent/pricing-table.json" });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/does not exist/);
  });

  test("fails when the file is malformed", () => {
    const { path, dir } = tempTableFile("not json {");
    try {
      const result = checkPricingTablePreflight({ DATACORE_PRICING_TABLE_PATH: path });
      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/not valid JSON/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails when currency is absent", () => {
    const { path, dir } = tempTableFile(JSON.stringify({ version: "v1", models: {} }));
    try {
      const result = checkPricingTablePreflight({ DATACORE_PRICING_TABLE_PATH: path });
      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/currency/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("passes and reports currency when the table exists and parses", () => {
    const { path, dir } = tempTableFile(VALID_TABLE);
    try {
      const result = checkPricingTablePreflight({ DATACORE_PRICING_TABLE_PATH: path });
      expect(result.ok).toBe(true);
      expect(result.currency).toBe("AUD");
      expect(result.error).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
