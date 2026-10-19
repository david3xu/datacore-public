import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { spawnCapturedCommand, writeCapturedCommandStreams, writeCombinedCommandOutput } from "../src/process.ts";
import { runCommandToLog } from "../src/product-doctor/utils.ts";
import { captureCommandOutput } from "../src/support-bundle.ts";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "operator-diagnostics-capture-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

describe("command capture adapters", () => {
  test("writes captured stdout and stderr to their artifact paths in order", () => {
    const dir = tempDir();
    const stdoutPath = join(dir, "stdout.txt");
    const stderrPath = join(dir, "stderr.txt");

    writeCapturedCommandStreams({ stdout: "out", stderr: "err" }, stdoutPath, stderrPath);

    expect(readFileSync(stdoutPath, "utf8")).toBe("out");
    expect(readFileSync(stderrPath, "utf8")).toBe("err");
  });

  test("writes combined command output in stdout-then-stderr order", () => {
    const outputPath = join(tempDir(), "combined.log");

    writeCombinedCommandOutput(outputPath, { stdout: "out", stderr: "err" });

    expect(readFileSync(outputPath, "utf8")).toBe("outerr");
  });

  test("Product Doctor logs both streams and preserves a nonzero exit status", () => {
    const logPath = join(tempDir(), "command.log");
    const command = [
      process.execPath,
      "-e",
      "process.stdout.write('out'); process.stderr.write('err'); process.exit(7)",
    ];

    expect(runCommandToLog(command, process.cwd(), logPath)).toBe(7);
    expect(readFileSync(logPath, "utf8")).toBe("outerr");
  });

  test("feature adapters retain their distinct missing-command messages", () => {
    const missingCommand = "/no/such/operator-diagnostics-command";
    const logPath = join(tempDir(), "missing.log");

    expect(runCommandToLog([missingCommand], process.cwd(), logPath)).toBe(127);
    expect(readFileSync(logPath, "utf8")).toContain(missingCommand);
    expect(readFileSync(logPath, "utf8")).toEndWith("\n");
    expect(captureCommandOutput([missingCommand])).toBe(`command not found: ${missingCommand}\n`);
  });

  test("support capture keeps stdout and stderr even when the command fails", () => {
    const command = [
      process.execPath,
      "-e",
      "process.stdout.write('out'); process.stderr.write('err'); process.exit(4)",
    ];

    expect(captureCommandOutput(command)).toBe("outerr");
  });

  test("shared spawn options preserve stderr suppression and timeout errors", () => {
    const completed = spawnCapturedCommand(
      [process.execPath, "-e", "process.stdout.write('out'); process.stderr.write('hidden')"],
      { stdin: "ignore", stderr: "ignore" },
    );
    expect(completed.stdout).toBe("out");
    expect(completed.stderr).toBe("");

    const timedOut = spawnCapturedCommand(
      [process.execPath, "-e", "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)"],
      { timeoutMs: 50 },
    );
    expect((timedOut.error as NodeJS.ErrnoException | undefined)?.code).toBe("ETIMEDOUT");
    expect(timedOut.status).toBe(null);
  });

  test("shared spawn options pass an explicit environment to the child", () => {
    const completed = spawnCapturedCommand(
      [process.execPath, "-e", "process.stdout.write(process.env.OPERATOR_DIAGNOSTICS_CAPTURE ?? '')"],
      { env: { OPERATOR_DIAGNOSTICS_CAPTURE: "present" } },
    );
    expect(completed.status).toBe(0);
    expect(completed.stdout).toBe("present");
  });

  test("shared spawn options preserve a caller-specific output limit", () => {
    const completed = spawnCapturedCommand(
      [process.execPath, "-e", "process.stdout.write('x'.repeat(1024))"],
      { maxBuffer: 128 },
    );
    expect((completed.error as NodeJS.ErrnoException | undefined)?.code).toBe("ENOBUFS");
    expect(completed.stdout).toBe("x".repeat(1024));
  });
});
