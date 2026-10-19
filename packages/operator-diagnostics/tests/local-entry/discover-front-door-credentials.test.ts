import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FRONT_DOOR_CREDENTIAL_ROLES,
  findFrontDoorCredentialRoleSpec,
} from "../../src/local-entry/credential-roles";
import { discoverFrontDoorCredentials } from "../../src/local-entry/discover-front-door-credentials";

describe("front-door credential discovery", () => {
  let workDir = "";

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), "front-door-creds-test-"));
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  test("registry contains exactly the documented roles", () => {
    expect(FRONT_DOOR_CREDENTIAL_ROLES.map((entry) => entry.role).sort()).toEqual(["code", "desktop"]);
  });

  test("registry env-var names are unique across roles", () => {
    const tokenVars = FRONT_DOOR_CREDENTIAL_ROLES.map((entry) => entry.tokenEnvVar);
    const agentIdVars = FRONT_DOOR_CREDENTIAL_ROLES.map((entry) => entry.agentIdEnvVar);
    expect(new Set(tokenVars).size).toBe(tokenVars.length);
    expect(new Set(agentIdVars).size).toBe(agentIdVars.length);
    expect(new Set([...tokenVars, ...agentIdVars]).size).toBe(tokenVars.length + agentIdVars.length);
  });

  test("findFrontDoorCredentialRoleSpec returns spec for known role", () => {
    const spec = findFrontDoorCredentialRoleSpec("desktop");
    expect(spec.role).toBe("desktop");
    expect(spec.tokenEnvVar.length).toBeGreaterThan(0);
    expect(spec.agentIdEnvVar.length).toBeGreaterThan(0);
    expect(spec.tokenEnvVar).not.toBe(spec.agentIdEnvVar);
  });

  test("discovers paired credentials for the desktop role", () => {
    const desktopSpec = findFrontDoorCredentialRoleSpec("desktop");
    const codeSpec = findFrontDoorCredentialRoleSpec("code");
    const tokenEnvPath = join(workDir, "client-tokens.env");
    writeFileSync(
      tokenEnvPath,
      [
        `${desktopSpec.tokenEnvVar}=desktop-token-value`,
        `${desktopSpec.agentIdEnvVar}=claude-desktop-fixture`,
        `${codeSpec.tokenEnvVar}=code-token-value`,
        `${codeSpec.agentIdEnvVar}=claude-code-fixture`,
        "",
      ].join("\n"),
      "utf8",
    );

    const creds = discoverFrontDoorCredentials("desktop", tokenEnvPath);
    expect(creds.role).toBe("desktop");
    expect(creds.token).toBe("desktop-token-value");
    expect(creds.agentId).toBe("claude-desktop-fixture");
  });

  test("throws a remediation-pointing error when token line is missing", () => {
    const desktopSpec = findFrontDoorCredentialRoleSpec("desktop");
    const tokenEnvPath = join(workDir, "client-tokens.env");
    writeFileSync(
      tokenEnvPath,
      `${desktopSpec.agentIdEnvVar}=claude-desktop-fixture\n`,
      "utf8",
    );

    expect(() => discoverFrontDoorCredentials("desktop", tokenEnvPath)).toThrow(
      new RegExp(`Missing ${desktopSpec.tokenEnvVar}`),
    );
  });

  test("throws a regenerate-pointing error when agent-id line is missing", () => {
    const desktopSpec = findFrontDoorCredentialRoleSpec("desktop");
    const tokenEnvPath = join(workDir, "client-tokens.env");
    writeFileSync(
      tokenEnvPath,
      `${desktopSpec.tokenEnvVar}=desktop-token-value\n`,
      "utf8",
    );

    expect(() => discoverFrontDoorCredentials("desktop", tokenEnvPath)).toThrow(
      new RegExp(`Missing ${desktopSpec.agentIdEnvVar}`),
    );
  });

  test("throws when the env file does not exist", () => {
    expect(() =>
      discoverFrontDoorCredentials("desktop", join(workDir, "does-not-exist.env")),
    ).toThrow(/Missing/);
  });
});
