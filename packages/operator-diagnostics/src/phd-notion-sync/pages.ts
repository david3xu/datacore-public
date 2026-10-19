// Read, write, and archive the Notion pages mirrored from Markdown files.
import { isJsonObject } from "@datacore/runtime-contracts/json";

import type { JsonObject } from "../json.ts";
import type { NotionClient } from "./client.ts";
import { DEFAULT_VAULT_DIR } from "./env.ts";
import { markdownToBlocks, richText } from "./markdown.ts";
import type { MarkdownFile, NotionBlock } from "./types.ts";
import { arrayField, recordField, stringField } from "./response-shape.ts";

const SOURCE_LABEL = "Git Markdown vault";
const NOTION_PAGE_SIZE = 100;

interface ExistingPage {
  readonly pageId: string;
  readonly hash?: string;
}

interface MirroredPage {
  readonly pageId: string;
  readonly relativePath: string;
}

async function* paginateResults(
  fetchPage: (cursor: string | undefined) => Promise<JsonObject>,
): AsyncGenerator<unknown> {
  let cursor: string | undefined;
  do {
    const result = await fetchPage(cursor);
    yield* arrayField(result, "results");
    cursor = typeof result.next_cursor === "string" ? result.next_cursor : undefined;
  } while (cursor);
}

export function pageProperties(titleProperty: string, file: MarkdownFile): JsonObject {
  const now = new Date().toISOString();
  return {
    [titleProperty]: { title: richText(file.title) },
    "File path": { rich_text: richText(file.relativePath) },
    "Content hash": { rich_text: richText(file.hash) },
    "Vault area": { rich_text: richText(file.area) },
    Source: { rich_text: richText(SOURCE_LABEL) },
    "Synced at": { date: { start: now } },
  };
}

export async function findPageByPath(
  client: NotionClient,
  databaseId: string,
  relativePath: string,
): Promise<ExistingPage | undefined> {
  const result = await client.post(`databases/${databaseId}/query`, {
    page_size: 1,
    filter: {
      property: "File path",
      rich_text: { equals: relativePath },
    },
  });
  const results = arrayField(result, "results");
  const first = results[0];
  if (!isJsonObject(first)) return undefined;
  return {
    pageId: stringField(first, "id"),
    hash: readRichTextProperty(first, "Content hash"),
  };
}

export async function listMirroredPages(
  client: NotionClient,
  databaseId: string,
): Promise<MirroredPage[]> {
  const pages: MirroredPage[] = [];
  for await (const item of paginateResults((cursor) =>
    client.post(`databases/${databaseId}/query`, {
      page_size: NOTION_PAGE_SIZE,
      start_cursor: cursor,
      filter: {
        and: [
          { property: "Source", rich_text: { equals: SOURCE_LABEL } },
          { property: "File path", rich_text: { starts_with: DEFAULT_VAULT_DIR } },
        ],
      },
    }),
  )) {
    if (!isJsonObject(item)) continue;
    const relativePath = readRichTextProperty(item, "File path");
    if (!relativePath) continue;
    pages.push({ pageId: stringField(item, "id"), relativePath });
  }

  return pages;
}

function readRichTextProperty(page: JsonObject, propertyName: string): string | undefined {
  const properties = recordField(page, "properties");
  const property = properties[propertyName];
  if (!isJsonObject(property)) return undefined;
  const richText = Array.isArray(property.rich_text) ? property.rich_text : undefined;
  if (!richText) return undefined;
  return richText
    .map((item) => (isJsonObject(item) && typeof item.plain_text === "string" ? item.plain_text : ""))
    .join("");
}

export async function replacePageChildren(
  client: NotionClient,
  pageId: string,
  blocks: NotionBlock[],
): Promise<void> {
  for await (const child of paginateResults((cursor) => {
    const suffix = cursor
      ? `?page_size=${NOTION_PAGE_SIZE}&start_cursor=${encodeURIComponent(cursor)}`
      : `?page_size=${NOTION_PAGE_SIZE}`;
    return client.get(`blocks/${pageId}/children${suffix}`);
  })) {
    if (!isJsonObject(child)) continue;
    await client.patch(`blocks/${stringField(child, "id")}`, { archived: true });
  }

  await appendChildren(client, pageId, blocks);
}

export async function appendChildren(
  client: NotionClient,
  pageId: string,
  blocks: NotionBlock[],
): Promise<void> {
  for (let start = 0; start < blocks.length; start += NOTION_PAGE_SIZE) {
    await client.patch(`blocks/${pageId}/children`, {
      children: blocks.slice(start, start + NOTION_PAGE_SIZE),
    });
  }
}
