import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";

export function resolveServiceBaseUrlFromEnv(
  env: NodeJS.ProcessEnv,
  urlKeys: readonly string[],
  portKey: string,
): string | undefined {
  for (const key of urlKeys) {
    const value = env[key]?.trim();
    if (value) return value;
  }
  const port = env[portKey]?.trim();
  return port ? `http://${LOCAL_LOOPBACK_HOST}:${port}` : undefined;
}

export function requireServiceBaseUrlFromEnv(
  env: NodeJS.ProcessEnv,
  urlKeys: readonly string[],
  portKey: string,
  errorMessage: string,
): string {
  const baseUrl = resolveServiceBaseUrlFromEnv(env, urlKeys, portKey);
  if (!baseUrl) throw new Error(errorMessage);
  return baseUrl;
}
