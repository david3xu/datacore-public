import { walkFiles } from "@datacore/platform-test-support";

export const COMMON_SKIPPED_SOURCE_SEGMENTS = [
  "node_modules",
  "_generated",
  "dist",
  "build",
] as const;

const SCANNED_EXTENSIONS = [".ts", ".sh"] as const;

function isScannable(path: string): boolean {
  return !path.endsWith(".test.ts")
    && SCANNED_EXTENSIONS.some((extension) => path.endsWith(extension));
}

export function walkScannableSourceFiles(root: string, skippedSegments: ReadonlySet<string>): string[] {
  return walkFiles(root, {
    include: isScannable,
    skipDir: (name) => name.startsWith(".") || skippedSegments.has(name),
  });
}
