import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { clearWorker, heartbeatWorker, PRESENCE_CONTRACT, presenceTmpPath, upsertWorker } from "./update-worker-presence";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "datacore-worker-presence-test-"));
  tempDirs.push(dir);
  return dir;
}

function readPayload(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { force: true, recursive: true });
  }
});

describe("worker presence updater", () => {
  test("creates a presence file and keeps workers sorted", () => {
    const path = join(makeTempDir(), "runtime", "worker-presence.json");

    upsertWorker(path, "codex@z", "codex-azure", "codex-azure", "azure-gpt-5.4", "222", "2026-05-03T01:02:03Z");
    upsertWorker(path, "codex@a", "codex-azure", "codex-azure", "azure-gpt-5.3-codex", "111", "2026-05-03T01:02:04Z");

    const payload = readPayload(path);
    expect(payload.contract).toBe(PRESENCE_CONTRACT);
    expect(payload.updated_at).toBe("2026-05-03T01:02:04Z");
    expect(payload.workers.map((worker: any) => worker.agent_id)).toEqual(["codex@a", "codex@z"]);
    expect(payload.workers[0]).toMatchObject({
      agent_id: "codex@a",
      cli: "codex-azure",
      last_heartbeat_at: "2026-05-03T01:02:04Z",
      launcher: "codex-azure",
      live_session_started_at: "2026-05-03T01:02:04Z",
      model_alias: "azure-gpt-5.3-codex",
      pid: "111",
      stale_after_seconds: 120,
    });
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  test("repairs invalid files and ignores invalid worker entries", () => {
    const path = join(makeTempDir(), "worker-presence.json");
    writeFileSync(path, "not-json", "utf8");

    upsertWorker(path, "codex@one", "codex-azure", "codex-azure", "azure-gpt-5.4", "123", "2026-05-03T01:02:03Z");
    const payload = readPayload(path);

    expect(payload.contract).toBe(PRESENCE_CONTRACT);
    expect(payload.workers).toHaveLength(1);
    expect(payload.workers[0].agent_id).toBe("codex@one");
  });

  test("normalizes valid JSON and prunes stale worker entries", () => {
    const path = join(makeTempDir(), "worker-presence.json");
    writeFileSync(path, JSON.stringify({
      contract: PRESENCE_CONTRACT,
      workers: [
        {
          agent_id: " codex@old ",
          last_heartbeat_at: "2026-05-03T01:00:00Z",
          pid: "999",
          stale_after_seconds: 30,
        },
        {
          agent_id: "codex@kept",
          last_heartbeat_at: "2026-05-03T01:01:50Z",
          pid: 123,
          stale_after_seconds: 30,
        },
        { agent_id: "" },
      ],
    }), "utf8");

    upsertWorker(path, "codex@new", "codex-azure", "codex-azure", "azure-gpt-5.4", "123", "2026-05-03T01:02:03Z");
    const payload = readPayload(path);

    expect(payload.workers.map((worker: any) => worker.agent_id)).toEqual(["codex@kept", "codex@new"]);
    expect(payload.workers[0]).toEqual({
      agent_id: "codex@kept",
      last_heartbeat_at: "2026-05-03T01:01:50Z",
      stale_after_seconds: 30,
    });
  });


  test("heartbeat refreshes a matching worker without changing session start", () => {
    const path = join(makeTempDir(), "worker-presence.json");
    upsertWorker(path, "codex@one", "codex-azure", "codex-azure", "azure-gpt-5.4", "123", "2026-05-03T01:02:03Z", 30);

    heartbeatWorker(path, "codex@one", "123", "2026-05-03T01:02:20Z", 30);
    const worker = readPayload(path).workers[0];

    expect(worker.live_session_started_at).toBe("2026-05-03T01:02:03Z");
    expect(worker.last_heartbeat_at).toBe("2026-05-03T01:02:20Z");
    expect(worker.stale_after_seconds).toBe(30);
  });

  test("heartbeat ignores mismatched pid", () => {
    const path = join(makeTempDir(), "worker-presence.json");
    upsertWorker(path, "codex@one", "codex-azure", "codex-azure", "azure-gpt-5.4", "123", "2026-05-03T01:02:03Z", 30);

    heartbeatWorker(path, "codex@one", "999", "2026-05-03T01:02:20Z", 30);

    expect(readPayload(path).workers[0].last_heartbeat_at).toBe("2026-05-03T01:02:03Z");
  });

  test("clear removes matching worker only when pid matches or is omitted", () => {
    const path = join(makeTempDir(), "worker-presence.json");
    upsertWorker(path, "codex@one", "codex-azure", "codex-azure", "azure-gpt-5.4", "123", "2026-05-03T01:02:03Z");
    upsertWorker(path, "codex@two", "codex-azure", "codex-azure", "azure-gpt-5.4", "456", "2026-05-03T01:02:04Z");

    clearWorker(path, "codex@one", "999", "2026-05-03T01:02:05Z");
    expect(readPayload(path).workers.map((worker: any) => worker.agent_id)).toEqual(["codex@one", "codex@two"]);

    clearWorker(path, "codex@one", "123", "2026-05-03T01:02:06Z");
    expect(readPayload(path).workers.map((worker: any) => worker.agent_id)).toEqual(["codex@two"]);

    clearWorker(path, "codex@two", undefined, "2026-05-03T01:02:07Z");
    expect(readPayload(path).workers).toEqual([]);
  });

  test("never reuses one temp path, so concurrent writers cannot share a buffer", () => {
    const path = join(makeTempDir(), "worker-presence.json");
    const first = presenceTmpPath(path);
    const second = presenceTmpPath(path);

    expect(first).not.toBe(second);
    // Namespaced by pid so separate updater processes cannot collide either.
    expect(first).toContain(String(process.pid));
    expect(first.startsWith(path)).toBe(true);
    expect(first.endsWith(".tmp")).toBe(true);
  });

  test("stays parseable while several updater processes write at once", async () => {
    // The real failure: every worker heartbeats in its own process and the bridge
    // advertises the whole fleet, so a shared `<path>.tmp` let one writer truncate
    // the buffer another was mid-write in. The rename then published a JSON string
    // cut in half, and readers reported "Unterminated string".
    const path = join(makeTempDir(), "worker-presence.json");
    const updater = join(import.meta.dir, "update-worker-presence.ts");

    const writers = Array.from({ length: 8 }, (_unused, index) =>
      Bun.spawn({
        cmd: [process.execPath, updater, path, "set", `worker@${index}`, "codex-azure", "codex-azure", "azure-gpt-5.4", String(1000 + index), "45"],
        stderr: "pipe",
        stdout: "pipe",
      }));

    // Read continuously while they run. Every observed file must be complete JSON.
    // The await is what lets Bun reap the children -- a synchronous spin never
    // yields, so exitCode would stay null forever.
    let reads = 0;
    const exits = Promise.all(writers.map((child) => child.exited));
    let finished = false;
    void exits.then(() => { finished = true; });

    while (!finished) {
      try {
        const raw = readFileSync(path, "utf8");
        if (raw.length > 0) {
          expect(() => JSON.parse(raw)).not.toThrow();
          reads += 1;
        }
      } catch (error) {
        // ENOENT before the first rename lands is fine; a parse failure is not.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      await Bun.sleep(1);
    }

    await exits;
    for (const child of writers) expect(child.exitCode).toBe(0);
    expect(reads).toBeGreaterThan(0);
    expect(readPayload(path).contract).toBe(PRESENCE_CONTRACT);
    // No temp files may survive a clean run.
    expect(readdirSync(dirname(path)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  test("CLI preserves the old set and clear contract", () => {
    const root = makeTempDir();
    const path = join(root, "worker-presence.json");
    const updater = join(import.meta.dir, "update-worker-presence.ts");

    const setResult = Bun.spawnSync({
      cmd: [process.execPath, updater, path, "set", "codex@cli", "codex-azure", "codex-azure", "azure-gpt-5.4", "777", "45"],
      stderr: "pipe",
      stdout: "pipe",
    });
    expect(setResult.exitCode).toBe(0);
    expect(readPayload(path).workers[0]).toMatchObject({ agent_id: "codex@cli", stale_after_seconds: 45 });

    const heartbeatResult = Bun.spawnSync({
      cmd: [process.execPath, updater, path, "heartbeat", "codex@cli", "777", "45"],
      stderr: "pipe",
      stdout: "pipe",
    });
    expect(heartbeatResult.exitCode).toBe(0);

    const clearResult = Bun.spawnSync({
      cmd: [process.execPath, updater, path, "clear", "codex@cli", "777"],
      stderr: "pipe",
      stdout: "pipe",
    });
    expect(clearResult.exitCode).toBe(0);
    expect(readPayload(path).workers).toEqual([]);
  });
});
