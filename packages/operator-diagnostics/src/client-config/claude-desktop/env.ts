import { existsSync } from "node:fs";
import { findFrontDoorCredentialRoleSpec } from "../../local-entry/credential-roles";
import { readFrontDoorCredentialValuesByRole } from "../../local-entry/discover-front-door-credentials";

interface ClientTokens {
  readonly claudeDesktopToken?: string;
  readonly claudeCodeToken?: string;
}

export function loadClientTokens(tokenEnvPath: string): ClientTokens {
  if (!existsSync(tokenEnvPath)) {
    throw new Error(`Missing ${tokenEnvPath}. Run bash scripts/basic-local-entry/setup.sh first.`);
  }
  const credentials = readFrontDoorCredentialValuesByRole(tokenEnvPath);
  return {
    claudeDesktopToken: credentials.desktop.token,
    claudeCodeToken: credentials.code.token,
  };
}

export function ensureClaudeDesktopToken(tokens: ClientTokens, tokenEnvPath: string): void {
  if (!tokens.claudeDesktopToken) {
    const desktopSpec = findFrontDoorCredentialRoleSpec("desktop");
    throw new Error(`${desktopSpec.tokenEnvVar} is missing from ${tokenEnvPath}`);
  }
}
