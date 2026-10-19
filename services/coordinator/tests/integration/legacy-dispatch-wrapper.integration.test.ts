import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

async function createTempDir(prefix: string): Promise<string> {
  return await mkdtemp(join(tmpdir(), prefix));
}

async function createExecutable(path: string, body: string): Promise<void> {
  await writeFile(path, body, { mode: 0o755 });
}

const wrapperPath = resolve(import.meta.dir, "../../deploy/ai-team/workers/dispatch-to-ai-agent.sh");

describe("AI-team legacy dispatch wrapper", () => {
  test("forwards task metadata to the legacy dispatcher via message-file", async () => {
    const workspace = await createTempDir("datacore-coordinator-cutover-");
    const legacyRoot = join(workspace, "legacy-office");
    const scriptsDir = join(legacyRoot, "scripts");

    await mkdir(scriptsDir, { recursive: true });

    await createExecutable(
      join(scriptsDir, "dispatch-to.sh"),
      [
        "#!/bin/sh",
        "set -eu",
        "agent=$1",
        "shift",
        "dry_run=0",
        "message_file=''",
        "while [ $# -gt 0 ]; do",
        "  case \"$1\" in",
        "    --dry-run) dry_run=1 ;;",
        "    --message-file) message_file=$2; shift ;;",
        "  esac",
        "  shift",
        "done",
        "printf 'agent=%s\\n' \"$agent\"",
        "printf 'dry_run=%s\\n' \"$dry_run\"",
        "printf 'message_start\\n'",
        "cat \"$message_file\"",
        "printf '\\nmessage_end\\n'",
      ].join("\n"),
    );

    const process = Bun.spawn({
      cmd: ["/bin/sh", wrapperPath],
      env: {
        DATACORE_LEGACY_DISPATCH_DRY_RUN: "1",
        DATACORE_LEGACY_OFFICE_ROOT: legacyRoot,
        DATACORE_TARGET_AGENT: "codex",
        DATACORE_TASK_ASSIGNED_TO: "codex",
        DATACORE_TASK_ID: "DCP-PL4-6",
        DATACORE_TASK_PROJECT: "ai-team",
        DATACORE_TASK_SUMMARY: "Verify cutover wrapper",
        DATACORE_TASK_TYPE: "implementation",
      },
      stderr: "pipe",
      stdout: "pipe",
    });

    const [exitCode, stdout, stderr] = await Promise.all([
      process.exited,
      new Response(process.stdout).text(),
      new Response(process.stderr).text(),
    ]);

    try {
      expect(exitCode).toBe(0);
      expect(stderr).toBe("");
      expect(stdout).toContain("agent=codex");
      expect(stdout).toContain("dry_run=1");
      expect(stdout).toContain("DCP-PL4-6");
      expect(stdout).toContain("PROJECT: ai-team");
      expect(stdout).toContain("ASSIGNED_TO: codex");
      expect(stdout).toContain("TASK_TYPE: implementation");
      expect(stdout).toContain("SUMMARY: Verify cutover wrapper");
      expect(stdout).toContain("You were dispatched by Datacore Coordinator.");
    } finally {
      await rm(workspace, { force: true, recursive: true });
    }
  });

  test("fails loudly when the legacy office root is missing", async () => {
    const process = Bun.spawn({
      cmd: ["/bin/sh", wrapperPath],
      env: {
        DATACORE_TARGET_AGENT: "codex",
        DATACORE_TASK_ID: "DCP-PL4-6",
        DATACORE_TASK_SUMMARY: "Verify missing root handling",
      },
      stderr: "pipe",
      stdout: "pipe",
    });

    const [exitCode, stderr] = await Promise.all([
      process.exited,
      new Response(process.stderr).text(),
    ]);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("DATACORE_LEGACY_OFFICE_ROOT is required.");
  });
});
