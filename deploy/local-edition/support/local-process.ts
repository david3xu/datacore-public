// Shared command execution contract and helpers for Local Edition support commands.
import { spawnSync } from "node:child_process";

export interface CommandResult {
  readonly status: number | null;
  readonly signal?: NodeJS.Signals | null;
  readonly stdout?: string;
  readonly stderr?: string;
}

export function requireArg(args: readonly string[], index: number): string {
  const value = args[index];
  if (!value) throw new Error("Missing required argument.");
  return value;
}

export function jsonFieldFromText(text: string, key: string): string {
  const payload = JSON.parse(text) as Record<string, unknown>;
  const value = payload[key];
  if (typeof value !== "string" || !value) throw new Error(`Missing JSON string field ${key}.`);
  return value;
}

export type CommandRunner = (
  command: string,
  args: readonly string[],
  options?: { readonly cwd?: string; readonly capture?: boolean; readonly env?: NodeJS.ProcessEnv },
) => CommandResult;

export function defaultRunner(
  command: string,
  args: readonly string[],
  options: { readonly cwd?: string; readonly capture?: boolean; readonly env?: NodeJS.ProcessEnv } = {},
): CommandResult {
  const result = spawnSync(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    encoding: options.capture ? "utf8" : undefined,
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.error) throw result.error;
  return {
    status: result.status,
    signal: result.signal,
    stdout: typeof result.stdout === "string" ? result.stdout : undefined,
    stderr: typeof result.stderr === "string" ? result.stderr : undefined,
  };
}

export function requireCommand(command: string, runner: CommandRunner = defaultRunner): void {
  const result = runner("sh", ["-lc", "command -v \"$1\" >/dev/null 2>&1", "sh", command], { capture: true });
  if (result.status !== 0) throw new Error(`Missing required command: ${command}`);
}

export function runCommand(
  command: string,
  args: readonly string[],
  runner: CommandRunner,
  cwd?: string,
  env?: NodeJS.ProcessEnv,
): void {
  const result = runner(command, args, { cwd, env });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status ?? `signal ${result.signal}`}`);
  }
}

export function captureCommand(
  command: string,
  args: readonly string[],
  runner: CommandRunner,
  cwd?: string,
  env?: NodeJS.ProcessEnv,
): string {
  const result = runner(command, args, { cwd, capture: true, env });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status ?? `signal ${result.signal}`}`);
  }
  return result.stdout ?? "";
}
