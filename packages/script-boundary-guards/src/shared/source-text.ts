import { readFileSync } from "node:fs";

export function hasMatchingUncommentedLine(source: string, matches: (line: string) => boolean): boolean {
  return source.split("\n").some((line) => {
    const withoutSlashComment = line.split("//")[0] ?? line;
    const uncommented = withoutSlashComment.split("#")[0] ?? withoutSlashComment;
    return matches(uncommented);
  });
}

export function matchingSourceFiles(
  paths: readonly string[],
  matches: (source: string) => boolean,
): string[] {
  return paths.filter((path) => {
    try {
      return matches(readFileSync(path, "utf8"));
    } catch {
      return false;
    }
  });
}
