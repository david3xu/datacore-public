import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative } from "node:path";
import { ROOT } from "./constants";
import { isExecutableNotFound, spawnCapturedCommand, writeCombinedCommandOutput } from "../process.ts";

export function relativeToRoot(path: string): string {
  return relative(ROOT, path) || ".";
}

export function runCommandToLog(command: readonly string[], cwd: string, logPath: string): number {
  mkdirSync(dirname(logPath), { recursive: true });
  const result = spawnCapturedCommand(command, { cwd });
  if (isExecutableNotFound(result.error)) {
    writeFileSync(logPath, `${result.error.message}\n`, "utf8");
    return 127;
  }
  writeCombinedCommandOutput(logPath, result);
  return result.status ?? (result.error ? 1 : 0);
}
