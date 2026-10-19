import type { JsonObject } from "../json.ts";

export type NotionBlock = JsonObject;

export type MarkdownFile = {
  relativePath: string;
  content: string;
  hash: string;
  title: string;
  area: string;
};
