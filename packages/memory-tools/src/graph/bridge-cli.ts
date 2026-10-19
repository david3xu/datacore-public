import { maybeWriteGraphDrafts, parseRuntimeWriteOptions, printJson, requireArg } from "./cli-common.ts";
import { extractBridgeGraph } from "./bridge-extractor.ts";
import { errorMessage } from "@datacore/workspace-tooling/error-message";

interface BridgeGraphCliArgs {
  readonly codeRoot: string;
  readonly markdownRoot: string;
  readonly project: string;
  readonly projectRoot: string;
}

function parseBridgeGraphCliArgs(argv: readonly string[]): BridgeGraphCliArgs {
  return {
    codeRoot: requireArg(argv, "--code-root"),
    markdownRoot: requireArg(argv, "--markdown-root"),
    project: requireArg(argv, "--project"),
    projectRoot: requireArg(argv, "--project-root"),
  };
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  let args: BridgeGraphCliArgs;
  try {
    args = parseBridgeGraphCliArgs(argv);
  } catch (error) {
    console.error(`bridge graph extractor: invalid input: ${errorMessage(error)}`);
    return 2;
  }

  try {
    const extraction = extractBridgeGraph(args);
    const writeback = await maybeWriteGraphDrafts(parseRuntimeWriteOptions(argv), extraction.edges);
    printJson({
      extractor: "bridge",
      extraction,
      ...(writeback ? { writeback } : {}),
    });
    return 0;
  } catch (error) {
    console.error(`bridge graph extractor: failed: ${errorMessage(error)}`);
    return 1;
  }
}
