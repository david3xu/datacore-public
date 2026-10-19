import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ComponentVersions, TokenReplacementOptions } from "./types";

const DEFAULT_TOKEN_FILES = [".env.example", "USER-GUIDE.md", "manifest.json"] as const;

export function versionTokenMap(versions: ComponentVersions): Record<string, string> {
  return {
    __DATACORE_RUNTIME_VERSION__: versions.runtime,
    __DATACORE_COORDINATOR_VERSION__: versions.coordinator,
    __DATACORE_GATEWAY_VERSION__: versions.gateway,
  };
}

export function replaceBundleVersionTokens(options: TokenReplacementOptions): void {
  const replacements = versionTokenMap(options.versions);
  for (const relativePath of options.files ?? DEFAULT_TOKEN_FILES) {
    const path = join(options.bundleDir, relativePath);
    let content = readFileSync(path, "utf8");
    for (const [token, value] of Object.entries(replacements)) {
      content = content.replaceAll(token, value);
    }
    writeFileSync(path, content, "utf8");
  }
}
