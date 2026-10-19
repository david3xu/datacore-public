import { parseOptions } from "./args";
import { runProof } from "./run-proof";

export async function handleRunCommand(command: string | undefined, rest: readonly string[]): Promise<number | undefined> {
  if (command !== "run") return undefined;
  const summary = await runProof(parseOptions(rest));
  console.log(JSON.stringify(summary, null, 2));
  return 0;
}
