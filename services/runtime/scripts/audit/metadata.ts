import { join } from "node:path";

import { bullet, exists, header, listDir, read, section } from "./shared.js";

export function cmdAdrs(): number {
  header("Architecture Decision Records");
  if (!exists("docs/decisions")) {
    console.log("  (docs/decisions/ missing)");
    return 1;
  }
  const files = listDir("docs/decisions")
    .filter((f) => /^\d{4}-.*\.md$/.test(f))
    .sort();

  section(`ADR files (${files.length})`);
  for (const f of files) {
    const source = read(join("docs/decisions", f));
    const statusMatch = source.match(/\*\*Status\*\*:\s*(\w+)/);
    const titleMatch = source.match(/^# ADR \d+ — (.+)$/m);
    const status = statusMatch ? statusMatch[1] : "(unknown status)";
    const title = titleMatch ? titleMatch[1] : f;
    bullet(`${f}  [${status}]  ${title}`);
  }
  console.log();
  return 0;
}

// ─── Release identity ────────────────────────────────────────────────

export function readPackageManifest(): {
  readonly datacore?: { readonly imageRepository?: string };
  readonly version?: string;
} {
  return JSON.parse(read("package.json")) as {
    readonly datacore?: { readonly imageRepository?: string };
    readonly version?: string;
  };
}

export function extractOpenApiVersion(): string | null {
  const match = read("contracts/http/openapi.yaml").match(/^  version:\s+(.+)$/m);
  return match?.[1]?.trim() ?? null;
}

export function cmdReleaseIdentity(): number {
  header("Release identity");
  const pkg = readPackageManifest();
  const imageRepository = pkg.datacore?.imageRepository ?? "(missing)";
  const version = pkg.version ?? "(missing)";
  const openApiVersion = extractOpenApiVersion() ?? "(missing)";

  section("package.json");
  bullet(`image repository: ${imageRepository}`);
  bullet(`runtime version:   ${version}`);

  section("surfaces");
  bullet(`OpenAPI version:   ${openApiVersion}`);

  console.log();
  return 0;
}
