import path from "node:path";
import { requireValue } from "@datacore/workspace-tooling/cli-args";
import { errorMessage } from "@datacore/workspace-tooling/error-message";

import { DEFAULT_VAULT_DIR, loadNotionSyncEnv } from "./env.ts";
import { readMarkdownFiles } from "./vault-files.ts";
import { syncNotionVault } from "./sync.ts";

type SyncOptions = {
  readonly rootDir: string;
  readonly vaultDir: string;
  readonly token?: string;
  readonly databaseId?: string;
  readonly dryRun: boolean;
  readonly force: boolean;
  readonly archiveMissing: boolean;
};

export async function main(argv: string[], baseEnv: NodeJS.ProcessEnv = process.env): Promise<number> {
  const options = parseArgs(argv, loadNotionSyncEnv(baseEnv));
  const files = await readMarkdownFiles(options.rootDir, options.vaultDir);

  if (options.dryRun) {
    console.log(`Dry run: would sync ${files.length} Markdown files from ${path.relative(options.rootDir, options.vaultDir)}`);
    for (const file of files) {
      console.log(` - ${file.relativePath}`);
    }
    return 0;
  }

  if (!options.token) {
    throw new Error("NOTION_TOKEN is required unless --dry-run is set.");
  }
  if (!options.databaseId) {
    throw new Error("NOTION_DATABASE_ID is required unless --dry-run is set.");
  }

  const summary = await syncNotionVault({
    token: options.token,
    databaseId: options.databaseId,
    force: options.force,
    archiveMissing: options.archiveMissing,
  }, files);
  console.log(
    `Notion PhD vault sync complete: ${summary.created} created, ${summary.updated} updated, ${summary.skipped} skipped, ${summary.archived} archived.`,
  );
  return 0;
}

function parseArgs(argv: string[], env: NodeJS.ProcessEnv): SyncOptions {
  const rootDir = path.resolve(env.DATACORE_PLATFORM_ROOT ?? process.cwd());
  let vaultDir = path.resolve(rootDir, env.DATACORE_PHD_VAULT_DIR ?? DEFAULT_VAULT_DIR);
  let dryRun = false;
  let force = false;
  let archiveMissing = env.NOTION_ARCHIVE_MISSING === "true";

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--force") {
      force = true;
    } else if (arg === "--archive-missing") {
      archiveMissing = true;
    } else if (arg === "--vault-dir") {
      vaultDir = path.resolve(rootDir, requireValue(argv, index, "--vault-dir requires a path."));
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return {
    rootDir,
    vaultDir,
    token: env.NOTION_TOKEN,
    databaseId: env.NOTION_DATABASE_ID,
    dryRun,
    force,
    archiveMissing,
  };
}

if (import.meta.main) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error(errorMessage(error));
      process.exit(1);
    });
}
