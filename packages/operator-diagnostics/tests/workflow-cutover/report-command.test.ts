import { describe, expect, test } from "bun:test";

import { main } from "../../src/workflow-cutover/report-command";

describe("coordinator cutover report CLI", () => {
  test("rejects malformed day counts before starting the report command", () => {
    expect(main(["--project", "smoke", "--min-days", "12ms"])).toBe(1);
    expect(main(["--project", "smoke", "--min-days", "1.5"])).toBe(1);
  });
});
