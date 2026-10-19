import { describe, expect, test } from "bun:test";
import { resolveTarget } from "../../src/doc-guards/authority-files";

describe("authority docs guard", () => {
  test("resolves repo-local markdown links relative to the source doc", () => {
    expect(resolveTarget("/repo/docs/guide.md", "../README.md#top")).toBe("/repo/README.md");
    expect(resolveTarget("/repo/docs/guide.md", "https://example.com")).toBeUndefined();
  });
});
