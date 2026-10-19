#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { readFileSync } from "node:fs";
import { ensureLocalEnv, envValue } from "./install-env-config";
import { ensureAzureCliEnv } from "./azure-cli-env";
import { copyPrivateFile, ensureWorkerPresence, missingWorkerTokenAgentIds, setWorkerToken, writeAzureWorkerRegistry } from "./worker-registry-config";
import { renderCoordinatorEnv, renderGatewayEnv, upsertEnvValue } from "./service-env-config";
import { jsonFieldFromText, requireArg } from "./local-process";

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...args] = argv;
  try {
    if (command === "ensure-local-env") ensureLocalEnv(requireArg(args, 0), requireArg(args, 1), requireArg(args, 2));
    else if (command === "ensure-azure-cli-env") await ensureAzureCliEnv(requireArg(args, 0));
    else if (command === "json-field") console.log(jsonFieldFromText(readFileSync(0, "utf8"), requireArg(args, 0)));
    else if (command === "env-value") console.log(envValue(requireArg(args, 0), requireArg(args, 1)));
    else if (command === "write-azure-worker-registry") writeAzureWorkerRegistry(requireArg(args, 0), requireArg(args, 1));
    else if (command === "missing-worker-token-agent-ids") console.log(missingWorkerTokenAgentIds(requireArg(args, 0)).join("\n"));
    else if (command === "set-worker-token") setWorkerToken(requireArg(args, 0), requireArg(args, 1), requireArg(args, 2));
    else if (command === "copy-private-file") copyPrivateFile(requireArg(args, 0), requireArg(args, 1));
    else if (command === "ensure-worker-presence") ensureWorkerPresence(requireArg(args, 0));
    else if (command === "render-coordinator-env") renderCoordinatorEnv(requireArg(args, 0), requireArg(args, 1), requireArg(args, 2), requireArg(args, 3), requireArg(args, 4), requireArg(args, 5), requireArg(args, 6), requireArg(args, 7), requireArg(args, 8), args[9] ?? "");
    else if (command === "render-gateway-env") renderGatewayEnv(requireArg(args, 0), requireArg(args, 1), requireArg(args, 2), requireArg(args, 3), requireArg(args, 4), requireArg(args, 5), requireArg(args, 6), requireArg(args, 7), requireArg(args, 8));
    else if (command === "upsert-env-value") upsertEnvValue(requireArg(args, 0), requireArg(args, 1), requireArg(args, 2));
    else {
      console.error("Usage: install-config.ts <command> [...args]");
      return 2;
    }
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
