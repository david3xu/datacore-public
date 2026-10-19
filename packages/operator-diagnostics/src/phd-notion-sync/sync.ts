// Orchestrate Markdown vault synchronization into the configured Notion database.
import { NotionClient } from "./client.ts";
import { prepareDatabaseForSync } from "./database.ts";
import { markdownToBlocks } from "./markdown.ts";
import {
  appendChildren,
  findPageByPath,
  listMirroredPages,
  pageProperties,
  replacePageChildren,
} from "./pages.ts";
import { stringField } from "./response-shape.ts";
import type { MarkdownFile } from "./types.ts";

type SyncSummary = {
  created: number;
  updated: number;
  skipped: number;
  archived: number;
};

type NotionSyncOptions = {
  readonly token: string;
  readonly databaseId: string;
  readonly force: boolean;
  readonly archiveMissing: boolean;
};

export async function syncNotionVault(
  options: NotionSyncOptions,
  files: readonly MarkdownFile[],
): Promise<SyncSummary> {
  const client = new NotionClient(options.token);
  const database = await prepareDatabaseForSync(client, options.databaseId);
  const summary: SyncSummary = { created: 0, updated: 0, skipped: 0, archived: 0 };

  for (const file of files) {
    const existing = await findPageByPath(client, options.databaseId, file.relativePath);
    if (existing && !options.force && existing.hash === file.hash) {
      summary.skipped += 1;
      continue;
    }

    const properties = pageProperties(database.titleProperty, file);
    const blocks = markdownToBlocks(file);
    if (existing) {
      await client.patch(`pages/${existing.pageId}`, { properties });
      await replacePageChildren(client, existing.pageId, blocks);
      summary.updated += 1;
    } else {
      const page = await client.post("pages", {
        parent: { database_id: options.databaseId },
        properties,
      });
      const pageId = stringField(page, "id");
      await appendChildren(client, pageId, blocks);
      summary.created += 1;
    }
  }

  if (options.archiveMissing) {
    const currentPaths = new Set(files.map((file) => file.relativePath));
    const mirroredPages = await listMirroredPages(client, options.databaseId);
    for (const page of mirroredPages) {
      if (!currentPaths.has(page.relativePath)) {
        await client.patch(`pages/${page.pageId}`, { archived: true });
        summary.archived += 1;
      }
    }
  }

  return summary;
}
