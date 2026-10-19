import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { renderEnv } from "@datacore/workspace-tooling/env-file";

import { APPEND_ORDER, CANONICAL_DEFAULTS, LEGACY_DEFAULTS, SECRET_KEYS } from "./root-env-defaults";
import { parseEnvContent } from "./root-env-parser";

type SecretFactory = () => string;

export interface RootEnvOptions {
  readonly envPath: string;
  readonly secretFactory?: SecretFactory;
}

function randomHex32(): string {
  return randomBytes(32).toString("hex");
}

export function prepareRootEnvContent(content: string, envPath: string, secretFactory: SecretFactory = randomHex32): string {
  const { values, order } = parseEnvContent(content);

  for (const key of SECRET_KEYS) {
    const value = values[key]?.trim() ?? "";
    if (!value || value.startsWith("change-me-")) values[key] = secretFactory();
  }

  values.DATACORE_DATABASE_URL = `postgres://datacore:${values.POSTGRES_PASSWORD}@postgres:5432/datacore`;
  values.DATACORE_RUNTIME_DATA_DIR = resolve(dirname(envPath), "deploy/compose/runtime-data");
  values.DATACORE_RUNTIME_IMAGE ??= "";
  values.DATACORE_HTTP_PORT ??= "43123";
  values.COORDINATOR_HTTP_PORT ??= "44110";
  values.GATEWAY_HTTP_PORT ??= "4210";
  values.PROVIDER_STUB_PORT ??= "43111";
  values.DATACORE_WORKER_BRIDGE_PORT ??= "43196";
  values.DATACORE_COORDINATOR_AGENT_ID ??= "";
  values.DATACORE_BOOTSTRAP_WORKER_AGENT_ID ??= "";
  values.DATACORE_GATEWAY_AGENT_ID ??= "";
  values.DATACORE_GATEWAY_CALLER_AGENT_ID ??= "";
  values.DATACORE_STORAGE_BACKEND ??= "postgres";
  values.DATACORE_SEARCH_BACKEND ??= "postgres";

  for (const [key, defaultValue] of Object.entries(CANONICAL_DEFAULTS)) {
    if (LEGACY_DEFAULTS[key]?.has(values[key]?.trim() ?? "")) values[key] = defaultValue;
  }

  for (const key of APPEND_ORDER) values[key] ??= "";
  return renderEnv({ values, order }, APPEND_ORDER);
}

export function prepareRootEnvFile(options: RootEnvOptions): void {
  writeFileSync(options.envPath, prepareRootEnvContent(readFileSync(options.envPath, "utf8"), options.envPath, options.secretFactory), "utf8");
}
