import { afterEach, describe, expect, test } from "bun:test";

import { DEFAULT_EVENT_LIST_LIMIT, loadOptions } from "../../src/admin/cutover/report.ts";

const ORIGINAL_ENV = { ...process.env };

function resetEnv(): void {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) {
      delete process.env[key];
    }
  }
  for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

afterEach(() => {
  resetEnv();
});

describe("loadOptions", () => {
  test("defaults cutover event list limit to the Runtime-supported maximum", () => {
    process.env.DATACORE_RUNTIME_URL = "http://127.0.0.1:43123";
    process.env.DATACORE_RUNTIME_BEARER_TOKEN = "dc_test";

    const options = loadOptions([]);

    expect(options.limit).toBe(DEFAULT_EVENT_LIST_LIMIT);
    expect(options.limit).toBe(100);
  });

  test("accepts an explicit lower cutover limit override", () => {
    process.env.DATACORE_RUNTIME_URL = "http://127.0.0.1:43123";
    process.env.DATACORE_RUNTIME_BEARER_TOKEN = "dc_test";
    process.env.DATACORE_CUTOVER_LIMIT = "25";

    const options = loadOptions([]);

    expect(options.limit).toBe(25);
  });
});
