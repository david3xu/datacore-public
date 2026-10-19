import { relative, sep } from "node:path";

export function toRepoRelativePath(root: string, absolutePath: string): string {
  return relative(root, absolutePath).split(sep).join("/");
}
