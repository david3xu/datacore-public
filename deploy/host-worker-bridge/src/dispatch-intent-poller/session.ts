import { sleep } from "@datacore/workspace-tooling/time";

/** Read the CLI's own session id from the first stream-json init record. */
export async function readAgentSessionId(
  logPath: string,
  options: {
    readonly timeoutMs?: number;
    readonly intervalMs?: number;
    readonly readFile?: (path: string) => Promise<string>;
  } = {},
): Promise<string | undefined> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const intervalMs = options.intervalMs ?? 100;
  const read = options.readFile ?? (async (path: string) => await Bun.file(path).text());
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let text = "";
    try {
      text = await read(logPath);
    } catch {
      text = "";
    }
    for (const line of text.split("\n").slice(0, 5)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) continue;
      let record: unknown;
      try {
        record = JSON.parse(trimmed);
      } catch {
        continue;
      }
      const candidate = record as { type?: unknown; session_id?: unknown };
      if (candidate.type !== "system") continue;
      if (typeof candidate.session_id === "string" && candidate.session_id.trim()) {
        return candidate.session_id.trim();
      }
    }
    if (Date.now() >= deadline) return undefined;
    await sleep(intervalMs);
  }
}

export type AgentSessionIdReader = typeof readAgentSessionId;
