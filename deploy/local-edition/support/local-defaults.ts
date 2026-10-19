export const DEFAULT_RUNTIME_HTTP_PORT = "43123";
export const DEFAULT_COORDINATOR_HTTP_PORT = "44110";
export const DEFAULT_GATEWAY_HTTP_PORT = "4210";
export const DEFAULT_PROVIDER_STUB_PORT = "43111";
export const DEFAULT_WORKER_BRIDGE_PORT = "43196";

export const LOCAL_DOCKER_RUNTIME_HOST = "runtime";
export const LOCAL_DOCKER_PROVIDER_HOST = "provider";

export function buildLocalDockerRuntimeUrl(
  port: string = DEFAULT_RUNTIME_HTTP_PORT,
): string {
  return `http://${LOCAL_DOCKER_RUNTIME_HOST}:${port}`;
}

export function buildLocalDockerProviderBaseUrl(
  port: string = DEFAULT_PROVIDER_STUB_PORT,
): string {
  return `http://${LOCAL_DOCKER_PROVIDER_HOST}:${port}`;
}
