/** Stable roles map to the token and agent-ID variables in generated config. */
export const FRONT_DOOR_CREDENTIAL_ROLES = [
  { role: "desktop", tokenEnvVar: "CLAUDE_DESKTOP_TOKEN", agentIdEnvVar: "CLAUDE_DESKTOP_AGENT_ID" },
  { role: "code", tokenEnvVar: "CLAUDE_CODE_TOKEN", agentIdEnvVar: "CLAUDE_CODE_AGENT_ID" },
] as const;

export type FrontDoorCredentialRole = typeof FRONT_DOOR_CREDENTIAL_ROLES[number]["role"];
type FrontDoorCredentialRoleSpec = typeof FRONT_DOOR_CREDENTIAL_ROLES[number];

export function findFrontDoorCredentialRoleSpec(role: FrontDoorCredentialRole): FrontDoorCredentialRoleSpec {
  const spec = FRONT_DOOR_CREDENTIAL_ROLES.find((entry) => entry.role === role);
  if (!spec) throw new Error(`No FrontDoorCredentialRoleSpec registered for role: ${role}`);
  return spec;
}
