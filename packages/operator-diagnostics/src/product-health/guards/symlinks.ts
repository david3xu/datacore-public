import { existsSync, lstatSync, readlinkSync } from "node:fs";

import { stripLeadingDotSlash, walkFiles } from "../../files.ts";

function readlinkTarget(path: string): string {
  try {
    return readlinkSync(path);
  } catch {
    return "unknown";
  }
}

export function findBrokenSymlinks(root = "."): string[] {
  const broken: string[] = [];
  for (const path of walkFiles(root, { followSymlinks: false, skipPrefixes: [[".git"], ["node_modules"]] })) {
    if (!lstatSync(path).isSymbolicLink() || existsSync(path)) continue;
    broken.push(`${stripLeadingDotSlash(path)} -> ${readlinkTarget(path)}`);
  }
  return broken;
}
