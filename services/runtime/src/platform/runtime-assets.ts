import { existsSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";

function sourceRoot(importMetaUrl: string): string {
  let cursor = dirname(fileURLToPath(importMetaUrl));
  for (;;) {
    if (existsSync(resolvePath(cursor, "package.json"))) {
      return cursor;
    }

    const parent = resolvePath(cursor, "..");
    if (parent === cursor) {
      return dirname(fileURLToPath(importMetaUrl));
    }
    cursor = parent;
  }
}

function compiledRoot(): string {
  return dirname(process.execPath);
}

export function resolveRuntimeAsset(
  importMetaUrl: string,
  sourceRelativePath: string,
  compiledRelativePath = sourceRelativePath,
): string {
  const candidates = [
    process.env.DATACORE_RUNTIME_ROOT
      ? resolvePath(process.env.DATACORE_RUNTIME_ROOT, compiledRelativePath)
      : null,
    resolvePath(sourceRoot(importMetaUrl), sourceRelativePath),
    resolvePath(compiledRoot(), compiledRelativePath),
  ].filter((value): value is string => value !== null);

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Runtime asset "${compiledRelativePath}" is missing. Checked: ${candidates.join(", ")}`,
  );
}
