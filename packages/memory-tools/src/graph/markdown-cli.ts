import { runRootedGraphCli } from "./cli-common.ts";
import { extractMarkdownGraph } from "./markdown-extractor.ts";

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  return runRootedGraphCli(
    argv,
    "markdown",
    extractMarkdownGraph,
  );
}
