import type { JsonObject } from "../json.ts";
import type { MarkdownFile, NotionBlock } from "./types.ts";

const RICH_TEXT_CHUNK_SIZE = 1900;

export function markdownToBlocks(file: MarkdownFile): NotionBlock[] {
  const lines = file.content.replace(/\r\n/g, "\n").split("\n");
  const blocks: NotionBlock[] = [
    paragraph(`Synced from ${file.relativePath}`),
    paragraph(`Content hash: ${file.hash}`),
  ];

  let index = 0;
  if (lines[index] === "---") {
    const end = lines.findIndex((line, lineIndex) => lineIndex > 0 && line === "---");
    if (end > 0) {
      blocks.push(heading(3, "YAML frontmatter"));
      blocks.push(...codeBlocks(lines.slice(0, end + 1).join("\n")));
      index = end + 1;
    }
  }

  let paragraphLines: string[] = [];
  const flushParagraph = (): void => {
    if (paragraphLines.length === 0) return;
    blocks.push(...textBlocks("paragraph", paragraphLines.join("\n")));
    paragraphLines = [];
  };

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();

    if (trimmed === "") {
      flushParagraph();
      index += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      flushParagraph();
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[index] ?? "");
        index += 1;
      }
      blocks.push(...codeBlocks(codeLines.join("\n")));
      index += 1;
      continue;
    }

    if (isTableStart(lines, index)) {
      flushParagraph();
      const tableLines: string[] = [];
      while (index < lines.length && (lines[index] ?? "").includes("|") && (lines[index] ?? "").trim() !== "") {
        tableLines.push(lines[index] ?? "");
        index += 1;
      }
      blocks.push(...codeBlocks(tableLines.join("\n")));
      continue;
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      blocks.push(heading(Math.min(headingMatch[1].length, 3), headingMatch[2]));
      index += 1;
      continue;
    }

    const bulletMatch = line.match(/^\s*[-*]\s+(.+)$/);
    if (bulletMatch) {
      flushParagraph();
      blocks.push(...textBlocks("bulleted_list_item", bulletMatch[1]));
      index += 1;
      continue;
    }

    const numberedMatch = line.match(/^\s*\d+\.\s+(.+)$/);
    if (numberedMatch) {
      flushParagraph();
      blocks.push(...textBlocks("numbered_list_item", numberedMatch[1]));
      index += 1;
      continue;
    }

    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      flushParagraph();
      blocks.push(...textBlocks("quote", quoteMatch[1]));
      index += 1;
      continue;
    }

    paragraphLines.push(line);
    index += 1;
  }

  flushParagraph();
  return blocks;
}

function isTableStart(lines: string[], index: number): boolean {
  const current = lines[index]?.trim() ?? "";
  const next = lines[index + 1]?.trim() ?? "";
  return current.startsWith("|") && current.endsWith("|") && /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(next);
}

function heading(level: number, content: string): NotionBlock {
  const type = `heading_${level}`;
  return richTextBlock(type, richText(content));
}

function paragraph(content: string): NotionBlock {
  return richTextBlock("paragraph", richText(content));
}

function textBlocks(type: "paragraph" | "bulleted_list_item" | "numbered_list_item" | "quote", content: string): NotionBlock[] {
  return chunkText(content).map((chunk) => richTextBlock(type, [richTextItem(chunk)]));
}

function richTextBlock(type: string, rich_text: JsonObject[]): NotionBlock {
  return {
    object: "block",
    type,
    [type]: { rich_text },
  };
}

function codeBlocks(content: string): NotionBlock[] {
  return chunkText(content).map((chunk) => ({
    object: "block",
    type: "code",
    code: {
      rich_text: [richTextItem(chunk)],
      language: "plain text",
    },
  }));
}

export function richText(content: string): JsonObject[] {
  return chunkText(content).map(richTextItem);
}

function richTextItem(content: string): JsonObject {
  return { type: "text", text: { content } };
}

function chunkText(content: string): string[] {
  if (content.length === 0) return [""];
  const chunks: string[] = [];
  for (let start = 0; start < content.length; start += RICH_TEXT_CHUNK_SIZE) {
    chunks.push(content.slice(start, start + RICH_TEXT_CHUNK_SIZE));
  }
  return chunks;
}
