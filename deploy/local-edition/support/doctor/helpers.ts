import { createHash } from "node:crypto";
import { accessSync, constants as fsConstants, existsSync, statSync } from "node:fs";
import { envValue } from "../install-env-config";

export function safeEnvValue(file: string, key: string): string | undefined {
  if (!existsSync(file)) return undefined;
  try {
    return envValue(file, key);
  } catch {
    return undefined;
  }
}

export function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, fsConstants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}
