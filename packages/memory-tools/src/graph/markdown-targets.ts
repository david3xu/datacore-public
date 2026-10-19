import { resolveGraphTargetPath } from "./file-walker.ts";

export function parseMarkdownTargets(
  fileContent: string,
  filePath: string,
  extensions: readonly string[],
): readonly string[] {
  const resolved = new Set<string>();

  for (const match of fileContent.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    const rawTarget = match[1]?.trim();
    if (
      !rawTarget ||
      rawTarget.startsWith("http://") ||
      rawTarget.startsWith("https://")
    ) continue;
    if (rawTarget.startsWith("#")) continue;

    const targetNoAnchor = rawTarget.split("#")[0] ?? "";
    if (!targetNoAnchor) continue;

    const candidate = resolveGraphTargetPath(filePath, targetNoAnchor);
    if (!candidate || !extensions.some((extension) => candidate.endsWith(extension))) {
      continue;
    }
    resolved.add(candidate);
  }

  return [...resolved].sort();
}
