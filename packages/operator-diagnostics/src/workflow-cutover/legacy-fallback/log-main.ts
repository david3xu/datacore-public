import { parseOptions, usage } from "./parse-options";
import { appendFallbackRecord } from "./write-record";
import { errorMessage } from "@datacore/workspace-tooling/error-message";

export function main(argv: readonly string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): number {
  try {
    const options = parseOptions(argv, env);
    if (options === "help") {
      console.log(usage());
      return 0;
    }
    console.log(appendFallbackRecord(options));
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    if (error instanceof Error && (error.message.startsWith("Unknown option:") || error.message.includes("detail is required"))) {
      if (!error.message.includes("Usage:")) console.error(usage());
    }
    return 1;
  }
}
