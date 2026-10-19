import { ROOT } from "./constants";
import { requireEnvValue } from "../env.ts";
import { dockerComposePluginAvailable } from "../docker-compose.ts";

export function dockerComposeStatusCommand(): string[] | undefined {
  if (dockerComposePluginAvailable(ROOT)) return ["docker", "compose", "ps"];
  if (Bun.which("docker-compose")) return ["docker-compose", "ps"];
  if (Bun.which("docker")) {
    return ["docker", "ps", "--filter", `label=com.docker.compose.project=${requireEnvValue("DATACORE_PLATFORM_COMPOSE_PROJECT")}`, "--format", "table {{.Names}}\t{{.Status}}"];
  }
  return undefined;
}
