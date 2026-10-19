import { assertGatewaySuccess, assertPlatformEvents, completedTaskMatches, parseJsonObject } from "./assertions";
import { parseArgs, readStdin } from "../shared/cli.ts";
import { updateEnvFile } from "./env";
import { allocatePorts } from "./ports";


export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  try {
    const values = parseArgs(rest);
    if (command === "allocate-ports") {
      console.log((await allocatePorts(Number.parseInt(values["--count"] ?? "4", 10))).join(" "));
      return 0;
    }
    if (command === "update-env") {
      updateEnvFile(values["--env"], {
        DATACORE_HTTP_PORT: values["--runtime-port"],
        COORDINATOR_HTTP_PORT: values["--coordinator-port"],
        GATEWAY_HTTP_PORT: values["--gateway-port"],
        PROVIDER_STUB_PORT: values["--provider-port"],
      });
      return 0;
    }
    if (command === "assert-completed-task") {
      return completedTaskMatches(parseJsonObject(await readStdin()), values["--task-id"]) ? 0 : 1;
    }
    if (command === "assert-gateway-success") {
      assertGatewaySuccess(parseJsonObject(await readStdin()), values["--request-id"]);
      return 0;
    }
    if (command === "assert-platform-events") {
      assertPlatformEvents(parseJsonObject(await readStdin()), values["--task-id"], values["--request-id"]);
      return 0;
    }
    console.error("Usage: helpers.ts <allocate-ports|update-env|assert-completed-task|assert-gateway-success|assert-platform-events> [options]");
    return 2;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
