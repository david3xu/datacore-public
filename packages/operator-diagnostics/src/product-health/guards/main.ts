import { findTrackedGeneratedState } from "./generated-state";
import { findExecutableLocalPaths } from "./local-paths";
import { findBrokenSymlinks } from "./symlinks";

function printFailures(header: string, failures: readonly string[]): number {
  if (!failures.length) return 0;
  console.error(header);
  console.error(failures.join("\n"));
  return 1;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const [command] = argv;
  if (command === "broken-symlinks") return printFailures("Broken symlinks:", findBrokenSymlinks());
  if (command === "generated-state") return printFailures("Tracked generated/local state files:", findTrackedGeneratedState());
  if (command === "executable-local-paths") return printFailures("Executable surfaces contain laptop-specific paths:", findExecutableLocalPaths());
  console.error("Usage: product-health guards <broken-symlinks|generated-state|executable-local-paths>");
  return 2;
}
