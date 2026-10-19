// Issue Local Entry front-door tokens and write their client environment file.
import { dirname, join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";

import {
  FRONT_DOOR_AGENT_SCOPES,
  RUNTIME_CLI_PATH,
  RUNTIME_SERVICE_NAME,
  defaultTokenEnvPath,
} from "./constants";
import { findFrontDoorCredentialRoleSpec, type FrontDoorCredentialRole } from "./credential-roles";
import { extractStringField } from "../json.ts";
import { runCapturedCommand, runInheritedCommand } from "../process.ts";
import { runtimeAgentTokenCommandArgs } from "../runtime-agent-token-commands.ts";

interface FrontDoorCredentialEntry {
  readonly role: FrontDoorCredentialRole;
  readonly token: string;
  readonly agentId: string;
}

function extractTokenFromOutput(output: string): string {
  try {
    return extractStringField(JSON.parse(output), "token");
  } catch {
    const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      try {
        return extractStringField(JSON.parse(lines[index]), "token");
      } catch {
        continue;
      }
    }
    throw new Error("Could not extract token from agent-create output");
  }
}

async function createOrReplaceAgentToken(
  rootDir: string,
  composeBaseCommand: readonly string[],
  agentId: string,
): Promise<string> {
  const composeFile = join(rootDir, "docker-compose.yml");
  await runInheritedCommand(
    [...composeBaseCommand, "-f", composeFile, "exec", "-T", RUNTIME_SERVICE_NAME, RUNTIME_CLI_PATH,
      ...runtimeAgentTokenCommandArgs({ kind: "revoke", agentId })],
    { cwd: rootDir },
  ).catch(() => 0);

  const createResult = runCapturedCommand(
    [...composeBaseCommand, "-f", composeFile, "exec", "-T", RUNTIME_SERVICE_NAME, RUNTIME_CLI_PATH,
      ...runtimeAgentTokenCommandArgs({ kind: "create", agentId, scopes: FRONT_DOOR_AGENT_SCOPES })],
    { cwd: rootDir },
  );
  if (createResult.exitCode !== 0) {
    throw new Error(createResult.stderr || createResult.stdout || `agent-create failed for ${agentId}`);
  }
  return extractTokenFromOutput(createResult.stdout);
}

function writeClientTokenEnv(outputPath: string, credentials: readonly FrontDoorCredentialEntry[]): void {
  mkdirSync(dirname(outputPath), { recursive: true });
  const lines: string[] = [];
  for (const entry of credentials) {
    const spec = findFrontDoorCredentialRoleSpec(entry.role);
    lines.push(`${spec.tokenEnvVar}=${entry.token}`);
    lines.push(`${spec.agentIdEnvVar}=${entry.agentId}`);
  }
  writeFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
}

export async function writeFrontDoorCredentialEnv(input: {
  readonly artifactDir: string;
  readonly codeAgentId: string;
  readonly composeBaseCommand: readonly string[];
  readonly desktopAgentId: string;
  readonly rootDir: string;
}): Promise<string> {
  const desktopToken = await createOrReplaceAgentToken(
    input.rootDir,
    input.composeBaseCommand,
    input.desktopAgentId,
  );
  const codeToken = await createOrReplaceAgentToken(
    input.rootDir,
    input.composeBaseCommand,
    input.codeAgentId,
  );
  const tokenEnvPath = defaultTokenEnvPath(input.artifactDir);
  writeClientTokenEnv(tokenEnvPath, [
    { role: "desktop", token: desktopToken, agentId: input.desktopAgentId },
    { role: "code", token: codeToken, agentId: input.codeAgentId },
  ]);
  return tokenEnvPath;
}
