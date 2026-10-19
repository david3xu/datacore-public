import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

export interface SpawnCapturedCommandResult {
  readonly error?: Error;
  readonly status: number | null;
  readonly stderr: string;
  readonly stdout: string;
}

export function isExecutableNotFound(error: Error | undefined): boolean {
  return error !== undefined && "code" in error && error.code === "ENOENT";
}

export function writeCapturedCommandStreams(
  result: Pick<SpawnCapturedCommandResult, "stdout" | "stderr">,
  stdoutPath: string,
  stderrPath: string,
): void {
  writeFileSync(stdoutPath, result.stdout, "utf8");
  writeFileSync(stderrPath, result.stderr, "utf8");
}

export function writeCombinedCommandOutput(
  path: string,
  result: Pick<SpawnCapturedCommandResult, "stdout" | "stderr">,
): void {
  writeFileSync(path, `${result.stdout}${result.stderr}`, "utf8");
}

export interface SpawnCapturedCommandOptions {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly maxBuffer?: number;
  readonly stdin?: "ignore" | "pipe";
  readonly stderr?: "ignore" | "pipe";
  readonly timeoutMs?: number;
}

type SpawnOptions = Pick<SpawnCapturedCommandOptions, "cwd" | "env">;

/** Node's sync capture contract for adapters that depend on ENOENT and maxBuffer behavior. */
export function spawnCapturedCommand(
  command: readonly string[],
  options: SpawnCapturedCommandOptions = {},
): SpawnCapturedCommandResult {
  const result = spawnSync(command[0], command.slice(1), {
    cwd: options.cwd,
    env: options.env,
    encoding: "utf8",
    ...(options.maxBuffer === undefined ? {} : { maxBuffer: options.maxBuffer }),
    stdio: [options.stdin ?? "pipe", "pipe", options.stderr ?? "pipe"],
    timeout: options.timeoutMs,
  });
  return {
    ...(result.error ? { error: result.error } : {}),
    status: result.status,
    stderr: result.stderr ?? "",
    stdout: result.stdout ?? "",
  };
}

export interface CapturedCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export function runCapturedCommand(cmd: readonly string[], options: SpawnOptions = {}): CapturedCommandResult {
  const proc = Bun.spawnSync({
    cmd: [...cmd],
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: proc.exitCode ?? 1,
    stdout: Buffer.from(proc.stdout).toString("utf8"),
    stderr: Buffer.from(proc.stderr).toString("utf8"),
  };
}

export function runQuietCommand(command: readonly string[], cwd?: string): string | undefined {
  try {
    const completed = runCapturedCommand(command, { cwd });
    const output = `${completed.stdout}${completed.stderr}`.trim();
    return completed.exitCode === 0 ? output : undefined;
  } catch {
    return undefined;
  }
}

export async function runInheritedCommand(cmd: readonly string[], options: SpawnOptions = {}): Promise<number> {
  const proc = Bun.spawn({
    cmd: [...cmd],
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  return await proc.exited;
}
