import { readFileSync, writeFileSync } from "node:fs";
import { renderEnv } from "@datacore/workspace-tooling/env-file";
import { parseEnvContent } from "./root-env-parser";

export function setEnvValueContent(content: string, key: string, value: string): string {
  const env = parseEnvContent(content);
  env.values[key] = value;
  return renderEnv(env, [key]);
}

export function setEnvValue(path: string, key: string, value: string): void {
  writeFileSync(path, setEnvValueContent(readFileSync(path, "utf8"), key, value), "utf8");
}
