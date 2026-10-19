import { join } from "node:path";

// Docker labels and workspace env variables used to match running Runtime
// containers back to their compose workspace.
export const COMPOSE_SERVICE_LABEL = "com.docker.compose.service";
export const WORKSPACE_DECLARED_RUNTIME_HOST_PORT_VAR = "DATACORE_HTTP_PORT";

const COMPOSE_WORKSPACES_DIRNAME_UNDER_HOME = join(".datacore-local", "compose-workspaces");

export function defaultComposeWorkspacesRoot(homeDir: string): string {
  return join(homeDir, COMPOSE_WORKSPACES_DIRNAME_UNDER_HOME);
}
