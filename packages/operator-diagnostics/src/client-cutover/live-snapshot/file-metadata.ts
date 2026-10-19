import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export function fileMetadata(path: string): { sha256: string; size_bytes: number } {
  const content = readFileSync(path);
  const digest = createHash("sha256");
  digest.update(content);
  return { sha256: digest.digest("hex"), size_bytes: content.byteLength };
}
