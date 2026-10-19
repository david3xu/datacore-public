import { parseProductHealthArgs } from "./args.ts";
import { runProductHealth } from "./run.ts";

export async function main(argv: readonly string[] = Bun.argv.slice(2)): Promise<number> {
  const parsed = parseProductHealthArgs(argv);
  const rootDir = process.env.DATACORE_PLATFORM_ROOT?.trim() || process.cwd();
  return runProductHealth({ ...parsed, rootDir });
}
