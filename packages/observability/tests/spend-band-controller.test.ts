import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { assessSpendBand, spendBandControllerMain, type RecordDecisionEventArgs } from "../src/spend-band-controller.ts";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "spend-band-controller-test-"));
}

function isoAt(hoursAgo: number, base: Date): string {
  return new Date(base.getTime() - hoursAgo * 60 * 60 * 1000).toISOString();
}

describe("assessSpendBand", () => {
  test("sums cost_cents across the live file and rotated siblings for today only", () => {
    const dir = tempDir();
    try {
      const livePath = join(dir, "llm-usage.jsonl");
      const now = new Date("2026-08-11T14:00:00.000Z");
      writeFileSync(livePath, `${JSON.stringify({ ts: isoAt(1, now), cost_cents: 100 })}\n`, "utf8");
      // Rotated file: one record from today, one from yesterday -- only
      // today's should count.
      writeFileSync(
        `${livePath}.2026-08-11T05-00-00-000Z`,
        [
          JSON.stringify({ ts: isoAt(10, now), cost_cents: 50 }),
          JSON.stringify({ ts: isoAt(30, now), cost_cents: 9999 }),
        ].join("\n") + "\n",
        "utf8",
      );
      const assessment = assessSpendBand({
        usageLogPath: livePath,
        floorCents: 150,
        ceilingCents: 300,
        cutoffHour: 0,
        currency: "USD",
        now,
      });
      expect(assessment.totalCents).toBe(150);
      expect(assessment.filesScanned).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ignores malformed lines and null cost_cents rather than throwing", () => {
    const dir = tempDir();
    try {
      const livePath = join(dir, "llm-usage.jsonl");
      const now = new Date("2026-08-11T14:00:00.000Z");
      writeFileSync(
        livePath,
        [
          "not json",
          JSON.stringify({ ts: isoAt(1, now), cost_cents: null }),
          JSON.stringify({ ts: isoAt(1, now), cost_cents: 75 }),
          "",
        ].join("\n"),
        "utf8",
      );
      const assessment = assessSpendBand({ usageLogPath: livePath, floorCents: 150, ceilingCents: 300, cutoffHour: 0, currency: "USD", now });
      expect(assessment.totalCents).toBe(75);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("treats a missing log directory as zero spend rather than throwing", () => {
    const assessment = assessSpendBand({
      usageLogPath: "/nonexistent/dir/llm-usage.jsonl",
      floorCents: 150,
      ceilingCents: 300,
      cutoffHour: 0,
      currency: "USD",
      now: new Date("2026-08-11T14:00:00.000Z"),
    });
    expect(assessment.totalCents).toBe(0);
    expect(assessment.filesScanned).toEqual([]);
  });

  test("floor gate passes when spend is at or above floor, cutoff passed", () => {
    const dir = tempDir();
    try {
      const livePath = join(dir, "llm-usage.jsonl");
      const now = new Date("2026-08-11T14:00:00.000Z");
      writeFileSync(livePath, `${JSON.stringify({ ts: isoAt(1, now), cost_cents: 200 })}\n`, "utf8");
      const assessment = assessSpendBand({ usageLogPath: livePath, floorCents: 150, ceilingCents: 300, cutoffHour: 0, currency: "USD", now });
      expect(assessment.cutoffPassed).toBe(true);
      expect(assessment.floorGatePassed).toBe(true);
      expect(assessment.floorKeeperNeeded).toBe(false);
      expect(assessment.ceilingBreached).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("floor gate passes below floor when the cutoff hour has not arrived yet", () => {
    const dir = tempDir();
    try {
      const livePath = join(dir, "llm-usage.jsonl");
      const now = new Date("2026-08-11T05:00:00.000Z"); // hour 5, local getHours() may differ but cutoff below covers it
      writeFileSync(livePath, `${JSON.stringify({ ts: now.toISOString(), cost_cents: 10 })}\n`, "utf8");
      const assessment = assessSpendBand({
        usageLogPath: livePath,
        floorCents: 150,
        ceilingCents: 300,
        cutoffHour: 23,
        currency: "USD",
        now,
      });
      expect(assessment.cutoffPassed).toBe(false);
      expect(assessment.floorGatePassed).toBe(true);
      expect(assessment.floorKeeperNeeded).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("floor keeper needed only once the cutoff has passed and spend is still under floor", () => {
    const dir = tempDir();
    try {
      const livePath = join(dir, "llm-usage.jsonl");
      const now = new Date("2026-08-11T14:00:00.000Z");
      writeFileSync(livePath, `${JSON.stringify({ ts: isoAt(1, now), cost_cents: 10 })}\n`, "utf8");
      const assessment = assessSpendBand({ usageLogPath: livePath, floorCents: 150, ceilingCents: 300, cutoffHour: 0, currency: "USD", now });
      expect(assessment.cutoffPassed).toBe(true);
      expect(assessment.floorGatePassed).toBe(false);
      expect(assessment.floorKeeperNeeded).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ceiling breach is also a passing floor gate (breach implies well above floor)", () => {
    const dir = tempDir();
    try {
      const livePath = join(dir, "llm-usage.jsonl");
      const now = new Date("2026-08-11T14:00:00.000Z");
      writeFileSync(livePath, `${JSON.stringify({ ts: isoAt(1, now), cost_cents: 350 })}\n`, "utf8");
      const assessment = assessSpendBand({ usageLogPath: livePath, floorCents: 150, ceilingCents: 300, cutoffHour: 0, currency: "USD", now });
      expect(assessment.ceilingBreached).toBe(true);
      expect(assessment.floorGatePassed).toBe(true);
      expect(assessment.floorKeeperNeeded).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("spendBandControllerMain", () => {
  function baseEnv(overrides: Record<string, string> = {}): { env: NodeJS.ProcessEnv; dir: string } {
    const dir = tempDir();
    const usageLogPath = join(dir, "llm-usage.jsonl");
    const pricingTablePath = join(dir, "pricing.json");
    writeFileSync(pricingTablePath, JSON.stringify({ version: "v1", currency: "USD", models: {} }), "utf8");
    writeFileSync(usageLogPath, "", "utf8");
    return {
      dir,
      env: {
        DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH: usageLogPath,
        DATACORE_FOUNDRY_DAILY_SPEND_FLOOR: "1.50",
        DATACORE_FOUNDRY_DAILY_SPEND_CEILING: "3.00",
        DATACORE_FOUNDRY_FLOOR_CHECK_CUTOFF_HOUR: "0",
        DATACORE_PRICING_TABLE_PATH: pricingTablePath,
        DATACORE_RUNTIME_URL: "http://127.0.0.1:1/mcp",
        DATACORE_TOKEN: "test-token",
        DATACORE_SPEND_BAND_SOURCE: "spend-band-controller",
        DATACORE_SPEND_BAND_PROJECT: "test-project",
        ...overrides,
      },
    };
  }

  for (const missing of [
    "DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH",
    "DATACORE_FOUNDRY_DAILY_SPEND_FLOOR",
    "DATACORE_FOUNDRY_DAILY_SPEND_CEILING",
    "DATACORE_FOUNDRY_FLOOR_CHECK_CUTOFF_HOUR",
    "DATACORE_PRICING_TABLE_PATH",
    "DATACORE_RUNTIME_URL",
    "DATACORE_TOKEN",
    "DATACORE_SPEND_BAND_SOURCE",
    "DATACORE_SPEND_BAND_PROJECT",
  ]) {
    test(`fails naming the missing var when ${missing} is absent`, async () => {
      const { env, dir } = baseEnv();
      try {
        const withoutVar = { ...env };
        delete withoutVar[missing];
        await expect(spendBandControllerMain(withoutVar, { stdout: () => {} })).rejects.toThrow(new RegExp(missing));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  test("passes without recording anything when spend is at or above floor", async () => {
    const { env, dir } = baseEnv();
    try {
      writeFileSync(env.DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH as string, `${JSON.stringify({ ts: new Date().toISOString(), cost_cents: 200 })}\n`, "utf8");
      let recorded = false;
      const exitCode = await spendBandControllerMain(env, {
        stdout: () => {},
        recordDecisionEvent: async () => {
          recorded = true;
        },
      });
      expect(exitCode).toBe(0);
      expect(recorded).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("passes without recording anything before the cutoff hour, even below floor", async () => {
    const { env, dir } = baseEnv({ DATACORE_FOUNDRY_FLOOR_CHECK_CUTOFF_HOUR: "23" });
    try {
      writeFileSync(env.DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH as string, `${JSON.stringify({ ts: new Date().toISOString(), cost_cents: 10 })}\n`, "utf8");
      let recorded = false;
      const now = new Date();
      now.setHours(0, 0, 0, 0);
      const exitCode = await spendBandControllerMain(env, {
        stdout: () => {},
        now: () => now,
        recordDecisionEvent: async () => {
          recorded = true;
        },
      });
      expect(exitCode).toBe(0);
      expect(recorded).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails and reports action-needed when below floor at cutoff, without recording", async () => {
    const { env, dir } = baseEnv();
    try {
      writeFileSync(env.DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH as string, `${JSON.stringify({ ts: new Date().toISOString(), cost_cents: 10 })}\n`, "utf8");
      let recorded = false;
      const lines: string[] = [];
      const exitCode = await spendBandControllerMain(env, {
        stdout: (message) => lines.push(message),
        recordDecisionEvent: async () => {
          recorded = true;
        },
      });
      expect(exitCode).toBe(1);
      expect(recorded).toBe(false);
      expect(lines.some((line) => line.includes("BELOW FLOOR AT CUTOFF"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails and records a decision event with the right shape when the ceiling is breached", async () => {
    const { env, dir } = baseEnv();
    try {
      writeFileSync(env.DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH as string, `${JSON.stringify({ ts: new Date().toISOString(), cost_cents: 350 })}\n`, "utf8");
      let captured: RecordDecisionEventArgs | undefined;
      const lines: string[] = [];
      const exitCode = await spendBandControllerMain(env, {
        stdout: (message) => lines.push(message),
        recordDecisionEvent: async (args) => {
          captured = args;
        },
      });
      expect(exitCode).toBe(1);
      expect(captured?.runtimeUrl).toBe(env.DATACORE_RUNTIME_URL);
      expect(captured?.token).toBe(env.DATACORE_TOKEN);
      expect(captured?.source).toBe(env.DATACORE_SPEND_BAND_SOURCE);
      expect(captured?.project).toBe(env.DATACORE_SPEND_BAND_PROJECT);
      expect(captured?.content).toContain("ceiling breached");
      expect(captured?.metadata.total_cents).toBe(350);
      expect(captured?.metadata.ceiling_cents).toBe(300);
      expect(lines.some((line) => line.includes("CEILING BREACHED"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("propagates a failure to record the decision event rather than swallowing it", async () => {
    const { env, dir } = baseEnv();
    try {
      writeFileSync(env.DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH as string, `${JSON.stringify({ ts: new Date().toISOString(), cost_cents: 350 })}\n`, "utf8");
      await expect(
        spendBandControllerMain(env, {
          stdout: () => {},
          recordDecisionEvent: async () => {
            throw new Error("ECONNREFUSED");
          },
        }),
      ).rejects.toThrow("ECONNREFUSED");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
