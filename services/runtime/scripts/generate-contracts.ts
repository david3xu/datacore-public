#!/usr/bin/env bun
/**
 * scripts/generate-contracts.ts
 *
 * Generates derived artifacts from the runtime-authoritative contract
 * sources:
 *
 *  - the MCP tool table inside `docs/architecture/api-surface.md`
 *  - the HTTP route table inside `docs/architecture/api-surface.md`
 *  - the CLI command table inside `docs/architecture/api-surface.md`
 *
 * Usage:
 *
 *   bun run generate:contracts        # write changes if any
 *   bun run generate:contracts --check # exit non-zero on drift, write nothing
 *
 * The --check mode is called by `bun run audit drift` (see scripts/audit.ts)
 * so CI fails if any generated section is stale.
 *
 * Scope notes per ADR 0003:
 *
 *  - `contracts/mcp/*.json` is the source of truth; the runtime loads it.
 *    This generator READS from it; it never writes contracts/mcp/ files.
 *  - `contracts/http/openapi.yaml` is hand-authored, guarded by the
 *    surface-parity test + `audit drift` surface checks.
 *  - Runtime-owned `contracts/event-schemas/*.json` plus the package-owned
 *    platform contracts under `@datacore/platform-contracts` stay
 *    hand-authored (ADR 0003 and platform ADR 0009). A generated copy of the
 *    Runtime event schemas and event-type list is published by
 *    `@datacore/runtime-contracts` for shared validation.
 *  - `contracts/http/_generated/platform-audit-events/*.json` is a
 *    generated local mirror of the package-owned platform audit-event
 *    schemas so shipped OpenAPI refs do not depend on repo-relative
 *    package paths.
 *  - The HTTP route table in api-surface.md is generated from
 *    `src/platform/contracts/endpoints.ts`, which is already the runtime
 *    authority for route shapes and OpenAPI parity.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";

import {
  listPlatformAuditEventContractAssets,
  readPlatformContractAsset,
} from "@datacore/platform-contracts/assets";

import {
  HTTP_API_PREFIX,
  ROUTE_TABLE,
} from "../src/platform/contracts/endpoints.ts";
import { CLI_COMMAND_TABLE } from "../src/platform/contracts/cli.ts";
import {
  GRAPH_EVENT_TYPES,
  SUPPORTED_EVENT_TYPES,
  TASK_EVENT_TYPES,
} from "../src/platform/events/types.ts";
import { RUNTIME_VERSION } from "../src/platform/contracts/runtime-identity.ts";
import {
  listFilesRecursive,
  loadRuntimeEventSchemaFiles,
  type GeneratedFile,
} from "./runtime-event-schema-files.ts";

const REPO = join(import.meta.dir, "..");
const WORKSPACE_ROOT = join(REPO, "../..");
const MCP_DIR = join(REPO, "contracts/mcp");
const API_SURFACE = join(REPO, "docs/architecture/api-surface.md");
const OPENAPI = join(REPO, "contracts/http/openapi.yaml");
const EVENT_SCHEMA_SOURCE_DIR = join(REPO, "contracts/event-schemas");
const EVENT_SCHEMA_PACKAGE_DIR = join(
  WORKSPACE_ROOT,
  "packages/runtime-contracts/generated/event-schemas",
);
const EVENT_SCHEMA_PACKAGE_MODULE = join(
  WORKSPACE_ROOT,
  "packages/runtime-contracts/generated/event-schema-assets.ts",
);
const OPENAPI_PLATFORM_AUDIT_DIR = join(
  REPO,
  "contracts/http/_generated/platform-audit-events",
);

// Marker pair that brackets the generated block inside api-surface.md.
// Keep the markers on their own lines; the regex below depends on that.
const MCP_START = "<!-- GENERATE:mcp-tools -->";
const MCP_END = "<!-- /GENERATE:mcp-tools -->";
const HTTP_START = "<!-- GENERATE:http-routes -->";
const HTTP_END = "<!-- /GENERATE:http-routes -->";
const CLI_START = "<!-- GENERATE:cli-commands -->";
const CLI_END = "<!-- /GENERATE:cli-commands -->";

interface ToolRow {
  readonly name: string;
  readonly description: string;
}

interface HttpRouteRow {
  readonly mapsTo: string;
  readonly method: string;
  readonly path: string;
}

interface CliCommandRow {
  readonly command: string;
  readonly flags: string;
  readonly purpose: string;
}

function loadMcpTools(): ToolRow[] {
  const rows: ToolRow[] = [];
  for (const entry of readdirSync(MCP_DIR).sort()) {
    if (!entry.endsWith(".json")) continue;
    const raw = JSON.parse(readFileSync(join(MCP_DIR, entry), "utf8")) as {
      name?: unknown;
      description?: unknown;
    };
    if (typeof raw.name !== "string" || !raw.name.trim()) {
      throw new Error(`contracts/mcp/${entry} is missing a string "name".`);
    }
    if (typeof raw.description !== "string" || !raw.description.trim()) {
      throw new Error(
        `contracts/mcp/${entry} is missing a string "description".`,
      );
    }
    rows.push({
      name: raw.name.trim(),
      description: raw.description.trim().replace(/\s+/g, " "),
    });
  }
  // Stable ordering by tool name, regardless of filesystem listing order.
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

function renderMcpTable(rows: readonly ToolRow[]): string {
  const lines = [
    "",
    "| Tool | Purpose |",
    "| --- | --- |",
    ...rows.map((r) => `| \`${r.name}\` | ${r.description} |`),
    "",
  ];
  return lines.join("\n");
}

function loadHttpRoutes(): HttpRouteRow[] {
  const rows: HttpRouteRow[] = [];
  for (const entry of ROUTE_TABLE) {
    if (!entry.openApiPath.startsWith(HTTP_API_PREFIX)) {
      continue;
    }

    if (!entry.apiSurfaceMapTo) {
      throw new Error(
        `Route ${entry.method} ${entry.openApiPath} is missing apiSurfaceMapTo in src/platform/contracts/endpoints.ts.`,
      );
    }

    rows.push({
      mapsTo: entry.apiSurfaceMapTo,
      method: entry.method,
      path: entry.openApiPath,
    });
  }
  return rows;
}

function renderHttpTable(rows: readonly HttpRouteRow[]): string {
  const renderMapTo = (value: string): string => {
    if (/^[a-z_]+$/.test(value)) {
      return `\`${value}\``;
    }
    const transitionMatch = value.match(/^([a-z_]+)( .+)$/);
    if (transitionMatch) {
      return `\`${transitionMatch[1]}\`${transitionMatch[2]}`;
    }
    return value;
  };

  const lines = [
    "",
    "| Method | Path | Maps to |",
    "| --- | --- | --- |",
    ...rows.map((r) => `| \`${r.method}\` | \`${r.path}\` | ${renderMapTo(r.mapsTo)} |`),
    "",
  ];
  return lines.join("\n");
}

function loadCliCommands(): CliCommandRow[] {
  return CLI_COMMAND_TABLE.map((entry) => ({
    command: entry.command,
    flags: entry.flags ?? "",
    purpose: entry.purpose,
  }));
}

function renderCliTable(rows: readonly CliCommandRow[]): string {
  const escapeCell = (value: string): string => value.replace(/\|/g, "\\|");
  const lines = [
    "",
    "| Command | Flags | Purpose |",
    "| --- | --- | --- |",
    ...rows.map((row) => `| \`${escapeCell(row.command)}\` | ${row.flags ? `\`${escapeCell(row.flags)}\`` : ""} | ${escapeCell(row.purpose)} |`),
    "",
  ];
  return lines.join("\n");
}

function spliceBlock(
  source: string,
  start: string,
  end: string,
  replacement: string,
): string {
  const startIdx = source.indexOf(start);
  const endIdx = source.indexOf(end);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(
      `Markers ${start} and ${end} not both found (or out of order) in the file.`,
    );
  }
  const before = source.slice(0, startIdx + start.length);
  const after = source.slice(endIdx);
  return `${before}\n${replacement}\n${after}`;
}

function regenerate(source: string): string {
  const withMcp = spliceBlock(
    source,
    MCP_START,
    MCP_END,
    renderMcpTable(loadMcpTools()),
  );

  const withHttp = spliceBlock(
    withMcp,
    HTTP_START,
    HTTP_END,
    renderHttpTable(loadHttpRoutes()),
  );

  return spliceBlock(
    withHttp,
    CLI_START,
    CLI_END,
    renderCliTable(loadCliCommands()),
  );
}

function syncOpenApiVersion(source: string): string {
  const lines = source.split("\n");
  const versionLineIndex = lines.findIndex((line) => line.startsWith("  version: "));
  if (versionLineIndex === -1) {
    throw new Error("contracts/http/openapi.yaml has no info.version line to sync.");
  }
  lines[versionLineIndex] = `  version: ${RUNTIME_VERSION}`;
  return lines.join("\n");
}

function normalizeContent(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

function loadPlatformAuditMirrorFiles(): GeneratedFile[] {
  return listPlatformAuditEventContractAssets().map((asset) => ({
    absolutePath: join(
      OPENAPI_PLATFORM_AUDIT_DIR,
      asset.relativePath.slice("audit-events/".length),
    ),
    content: normalizeContent(readPlatformContractAsset(asset.relativePath)),
  }));
}

function renderRuntimeEventSchemaModule(files: readonly GeneratedFile[]): string {
  const rows = files.map((file, index) => {
    const schemaPath = relative(EVENT_SCHEMA_PACKAGE_DIR, file.absolutePath)
      .split("\\")
      .join("/");
    const relativeModulePath = relative(
      dirname(EVENT_SCHEMA_PACKAGE_MODULE),
      file.absolutePath,
    )
      .split("\\")
      .join("/");
    const modulePath = relativeModulePath.startsWith(".")
      ? relativeModulePath
      : `./${relativeModulePath}`;
    return {
      importName: `schema${index}`,
      modulePath,
      schemaKey: `event-schemas/${schemaPath}`,
    };
  });
  return normalizeContent(
    [
      "// Generated from Runtime event schemas and types.ts. Do not edit.",
      "",
      ...rows.map((row) => `import ${row.importName} from ${JSON.stringify(row.modulePath)};`),
      "",
      "export const RUNTIME_GRAPH_EVENT_TYPES = [",
      ...GRAPH_EVENT_TYPES.map((type) => `  ${JSON.stringify(type)},`),
      "] as const;",
      "",
      "export const RUNTIME_SUPPORTED_EVENT_TYPES = [",
      ...SUPPORTED_EVENT_TYPES.map((type) => `  ${JSON.stringify(type)},`),
      "] as const;",
      "",
      "export const RUNTIME_TASK_EVENT_TYPES = [",
      ...TASK_EVENT_TYPES.map((type) => `  ${JSON.stringify(type)},`),
      "] as const;",
      "",
      "export const RUNTIME_EVENT_SCHEMA_ASSETS = {",
      ...rows.map((row) => `  ${JSON.stringify(row.schemaKey)}: ${row.importName},`),
      "} as const;",
      "",
    ].join("\n"),
  );
}

function syncGeneratedSourceFile(
  absolutePath: string,
  content: string,
  check: boolean,
): boolean {
  const changed =
    !existsSync(absolutePath) || readFileSync(absolutePath, "utf8") !== content;
  if (changed && !check) {
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content);
  }
  return changed;
}

function syncGeneratedFiles(
  rootDir: string,
  files: readonly GeneratedFile[],
  check: boolean,
): boolean {
  const expected = new Map(files.map((file) => [file.absolutePath, file.content]));
  const existing = listFilesRecursive(rootDir)
    .map((rel) => join(rootDir, rel))
    .filter((abs) => abs.endsWith(".json"));

  let changed = existing.length !== expected.size;

  for (const [abs, content] of expected) {
    if (!existsSync(abs) || readFileSync(abs, "utf8") !== content) {
      changed = true;
    }
  }

  for (const abs of existing) {
    if (!expected.has(abs)) {
      changed = true;
    }
  }

  if (!changed || check) {
    return changed;
  }

  rmSync(rootDir, { recursive: true, force: true });
  for (const [abs, content] of expected) {
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return true;
}

function main(): number {
  const check = process.argv.includes("--check");
  const currentApiSurface = readFileSync(API_SURFACE, "utf8");
  const nextApiSurface = regenerate(currentApiSurface);
  const currentOpenApi = readFileSync(OPENAPI, "utf8");
  const nextOpenApi = syncOpenApiVersion(currentOpenApi);
  const runtimeEventSchemaFiles = loadRuntimeEventSchemaFiles(
    EVENT_SCHEMA_SOURCE_DIR,
    EVENT_SCHEMA_PACKAGE_DIR,
  ).map((file) => ({
    ...file,
    content: normalizeContent(file.content),
  }));

  const generatedPlatformAuditChanged = syncGeneratedFiles(
    OPENAPI_PLATFORM_AUDIT_DIR,
    loadPlatformAuditMirrorFiles(),
    check,
  );
  const generatedRuntimeContractChanged = syncGeneratedFiles(
    EVENT_SCHEMA_PACKAGE_DIR,
    runtimeEventSchemaFiles,
    check,
  );
  const generatedRuntimeEventSchemaModuleChanged = syncGeneratedSourceFile(
    EVENT_SCHEMA_PACKAGE_MODULE,
    renderRuntimeEventSchemaModule(runtimeEventSchemaFiles),
    check,
  );

  const apiSurfaceChanged = currentApiSurface !== nextApiSurface;
  const openApiChanged = currentOpenApi !== nextOpenApi;

  if (
    !apiSurfaceChanged && !openApiChanged &&
    !generatedPlatformAuditChanged && !generatedRuntimeContractChanged &&
    !generatedRuntimeEventSchemaModuleChanged
  ) {
    if (!check) console.log("No generated contract changes.");
    return 0;
  }

  if (check) {
    if (apiSurfaceChanged) {
      console.error(
        "DRIFT: docs/architecture/api-surface.md is out of date relative to contracts/mcp/, src/platform/contracts/endpoints.ts, and/or src/platform/contracts/cli.ts.",
      );
    }
    if (openApiChanged) {
      console.error(
        "DRIFT: contracts/http/openapi.yaml info.version is out of date relative to package.json.",
      );
    }
    if (generatedPlatformAuditChanged) {
      console.error(
        "DRIFT: contracts/http/_generated/platform-audit-events/ is out of date relative to @datacore/platform-contracts.",
      );
    }
    if (generatedRuntimeContractChanged || generatedRuntimeEventSchemaModuleChanged) {
      console.error(
        "DRIFT: packages/runtime-contracts event-schema assets are out of date relative to services/runtime/contracts/event-schemas/ or services/runtime/src/platform/events/types.ts.",
      );
    }
    console.error("Run `bun run generate:contracts` to regenerate.");
    return 1;
  }

  if (apiSurfaceChanged) {
    writeFileSync(API_SURFACE, nextApiSurface);
  }
  if (openApiChanged) {
    writeFileSync(OPENAPI, nextOpenApi);
  }
  console.log("Regenerated derived contract artifacts.");
  return 0;
}

process.exit(main());
