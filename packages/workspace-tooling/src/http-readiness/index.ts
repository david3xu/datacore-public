/**
 * Shared HTTP readiness helpers. Two distinct concepts:
 * - probeReady: one-shot HEAD-style probe (fail fast). Used by status checks.
 * - waitForReady: bounded polling until the URL returns success or attempts exhausted. Used by start/install flows.
 *
 * Both shell out to curl through the caller's CommandRunner so each tool's
 * spawnSync/exec surface stays consistent.
 */

export interface ProbeReadyOptions {
  readonly connectTimeoutSeconds: number;
  readonly maxTimeSeconds: number;
}

export interface WaitForReadyOptions {
  readonly maxAttempts: number;
  readonly retryDelaySeconds: number;
}

export interface CommandResult {
  readonly status: number | null;
  readonly stdout?: string;
  readonly stderr?: string;
}

export type CommandRunner = (
  command: string,
  args: readonly string[],
  options?: { readonly capture?: boolean },
) => CommandResult;

export function probeReady(url: string, runner: CommandRunner, options: ProbeReadyOptions): boolean {
  const result = runner(
    "curl",
    ["-fsS", "--connect-timeout", String(options.connectTimeoutSeconds), "--max-time", String(options.maxTimeSeconds), url],
    { capture: true },
  );
  return result.status === 0;
}

export function waitForReady(
  url: string,
  label: string,
  runner: CommandRunner,
  options: WaitForReadyOptions,
): void {
  for (let attempt = 0; attempt < options.maxAttempts; attempt += 1) {
    if (runner("curl", ["-fsS", url], { capture: true }).status === 0) return;
    runner("sleep", [String(options.retryDelaySeconds)]);
  }
  throw new Error(`Timed out waiting for ${label} at ${url} (after ${options.maxAttempts} attempts).`);
}
