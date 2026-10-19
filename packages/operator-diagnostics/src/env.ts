export function requireEnvValue(
  key: string,
  env: NodeJS.ProcessEnv = process.env,
  missingMessage = `${key} must be set explicitly.`,
): string {
  const value = env[key]?.trim();
  if (!value) {
    throw new Error(missingMessage);
  }
  return value;
}
