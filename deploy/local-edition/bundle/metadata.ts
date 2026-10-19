#!/usr/bin/env bun
export { parseArgs } from "./args";
export { readJsonObject } from "./json";
export { main } from "./metadata-main";
export { replaceBundleVersionTokens, versionTokenMap } from "./tokens";
export type { ComponentPackagePaths, ComponentVersions, TokenReplacementOptions } from "./types";
export { readComponentVersions, readPackageVersion, shellVersionLine } from "./versions";

import { main } from "./metadata-main";

if (import.meta.main) process.exit(main());
