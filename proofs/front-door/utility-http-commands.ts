import { parseArgs, required } from "./common";
import { seedTaskViaHttp } from "./runtime-client";

export async function handleHttpUtilityCommand(command: string | undefined, rest: readonly string[]): Promise<number | undefined> {
  if (command === "seed-task-http") {
    const values = parseArgs(rest);
    await seedTaskViaHttp({
      apiBase: required(values, "api-base"),
      authHeader: required(values, "auth-header"),
      values,
    });
    return 0;
  }
  return undefined;
}
