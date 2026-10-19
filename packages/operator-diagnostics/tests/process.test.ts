import { describe, expect, test } from "bun:test";

import { runCapturedCommand } from "../src/process.ts";
import { runQuietCommand } from "../src/process.ts";

describe("operator command execution", () => {
  test("shares captured stdout and stderr while preserving each result contract", () => {
    const command = [
      process.execPath,
      "-e",
      "process.stdout.write(' output '); process.stderr.write(' detail ')",
    ];

    expect(runCapturedCommand(command)).toEqual({
      exitCode: 0,
      stdout: " output ",
      stderr: " detail ",
    });
    expect(runQuietCommand(command)).toBe("output  detail");
  });

  test("quiet commands omit output from unsuccessful or unstartable processes", () => {
    expect(runQuietCommand([process.execPath, "-e", "process.stderr.write('failure'); process.exit(1)"])).toBeUndefined();
    expect(runQuietCommand(["/no/such/operator-diagnostics-command"])).toBeUndefined();
  });
});
