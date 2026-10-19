import { readFileSync } from "node:fs";

import { resolveRuntimeAsset } from "../runtime-assets.js";

interface RuntimePackageMetadata {
  readonly datacore?: {
    readonly serviceName?: string;
  };
  readonly version?: string;
}

function readPackageMetadata(): RuntimePackageMetadata {
  try {
    return JSON.parse(
      readFileSync(resolveRuntimeAsset(import.meta.url, "package.json"), "utf8"),
    ) as RuntimePackageMetadata;
  } catch {
    return {};
  }
}

const pkg = readPackageMetadata();

export const SERVICE_NAME =
  typeof pkg.datacore?.serviceName === "string" && pkg.datacore.serviceName.length > 0
    ? pkg.datacore.serviceName
    : "datacore";

export const RUNTIME_VERSION =
  typeof pkg.version === "string" && pkg.version.length > 0
    ? pkg.version
    : "0.0.0-unknown";
