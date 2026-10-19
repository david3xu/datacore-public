import {
  listPlatformAuditEventContractAssets,
  resolvePlatformContractAsset,
} from "@datacore/platform-contracts/assets";
import * as runtimeMcp from "@datacore/runtime-contracts/runtime-mcp";
import * as runtimeHttpPaths from "@datacore/runtime-contracts/runtime-http-paths";

import {
  bullet,
  exists,
  header,
  listDir,
  listFilesRecursively,
  read,
  section,
} from "./shared.js";

export function extractHttpRuntimeRoutes(): Set<string> {
  // Read directly from the route registry rather than scraping the
  // dispatcher source. The registry is the runtime's authoritative
  // declaration of routes; reflecting it is what makes drift detection
  // a real check rather than a regex proxy.
  const source = read("src/platform/contracts/endpoints.ts");

  // Build a lookup of `export const NAME = "..."` from the same file so
  // we can resolve template-literal route values like
  // `${HTTP_API_PREFIX}/events`.
  const constants = new Map<string, string>();
  for (const [name, value] of Object.entries(runtimeHttpPaths)) {
    if (typeof value === "string") {
      constants.set(name, value);
    }
  }
  for (const [name, value] of Object.entries(runtimeMcp)) {
    if (typeof value === "string") {
      constants.set(name, value);
    }
  }
  // Match both exported and module-private constants. Constants used
  // only inside endpoints.ts are deliberately un-exported (dead-export
  // hygiene); they still need to participate in template-literal
  // resolution.
  const declRe = /(?:export )?const ([A-Z_]+)(?::[^=]+)?\s*=\s*(?:`([^`]+)`|"([^"]+)"|([A-Z_]+))(?:\s*as const)?;?/g;
  for (const m of source.matchAll(declRe)) {
    const name = m[1];
    const raw = m[2] ?? m[3] ?? (m[4] ? `\${${m[4]}}` : "");
    constants.set(name, raw);
  }

  // Repeatedly substitute `${IDENT}` references using the lookup until
  // a fixed point (one pass is enough for the current depth, but the
  // loop guards against future nesting).
  const expand = (value: string): string => {
    let prev = "";
    let curr = value;
    while (curr !== prev) {
      prev = curr;
      curr = curr.replace(/\$\{([A-Z_]+)\}/g, (_, id) => constants.get(id) ?? "");
    }
    return curr;
  };
  // Resolve the constants themselves first so the openApiPath pass can
  // reference fully-resolved values.
  for (const [name, raw] of constants) constants.set(name, expand(raw));

  // Pull every `openApiPath: <expr>,` line and resolve it.
  const routes = new Set<string>();
  const lineRe = /openApiPath:\s*(.+?),?\n/g;
  for (const m of source.matchAll(lineRe)) {
    const value = m[1].trim();
    let resolved: string;
    const tpl = value.match(/^`([^`]+)`$/);
    const str = value.match(/^"([^"]+)"$/);
    if (tpl) resolved = expand(tpl[1]);
    else if (str) resolved = str[1];
    else resolved = constants.get(value) ?? "";
    if (resolved.startsWith("/")) routes.add(resolved);
  }
  return routes;
}

export function extractOpenApiRoutes(): Set<string> {
  const yaml = read("contracts/http/openapi.yaml");
  const routes = new Set<string>();
  for (const line of yaml.split("\n")) {
    const m = line.match(/^ {2}(\/[A-Za-z0-9/_{}\-.]+):/);
    if (m) routes.add(m[1]);
  }
  return routes;
}

export function diffSets(left: Set<string>, right: Set<string>): string[] {
  return [...left].filter((v) => !right.has(v)).sort();
}

export function cmdRoutes(): number {
  const runtime = extractHttpRuntimeRoutes();
  const openapi = extractOpenApiRoutes();

  header("HTTP route surface");

  section(`runtime — src/transport/http/index.ts (${runtime.size})`);
  for (const r of [...runtime].sort()) bullet(r);

  section(`OpenAPI — contracts/http/openapi.yaml (${openapi.size})`);
  for (const r of [...openapi].sort()) bullet(r);

  const runtimeOnly = diffSets(runtime, openapi);
  const openapiOnly = diffSets(openapi, runtime);

  section(`in runtime but NOT in OpenAPI (${runtimeOnly.length})`);
  if (runtimeOnly.length === 0) bullet("(none)");
  else for (const r of runtimeOnly) bullet(r);

  section(`in OpenAPI but NOT in runtime (${openapiOnly.length})`);
  if (openapiOnly.length === 0) bullet("(none)");
  else for (const r of openapiOnly) bullet(r);

  console.log();
  return 0;
}

// ─── MCP tools ────────────────────────────────────────────────────────

export function extractMcpRuntimeTools(): Set<string> {
  // As of slice 7 the runtime loads tools from contracts/mcp/ via
  // src/platform/contracts/mcp-tools.ts (MCP_TOOL_CONTRACTS). The
  // "runtime tool set" is whatever dispatchToolCall has a `case "<n>":`
  // or `case runtimeMcp.MCP_TOOL_*:` branch for, cross-referenced against
  // the contract files so JSON-RPC method cases (initialize, ping,
  // tools/list) do not leak in.
  const contractNames = extractMcpContractTools();
  const dispatched = new Set<string>();

  const runtimeMcpConstants = new Map<string, string>();
  for (const [key, value] of Object.entries(runtimeMcp)) {
    if (key.startsWith("MCP_TOOL_") && typeof value === "string") {
      runtimeMcpConstants.set(key, value);
    }
  }

  for (const file of listDir("src/transport/mcp").filter((entry) => entry.endsWith(".ts"))) {
    const source = read(`src/transport/mcp/${file}`);
    for (const m of source.matchAll(/case\s+"([a-z_]+)":/g)) {
      if (contractNames.has(m[1])) dispatched.add(m[1]);
    }
    for (const m of source.matchAll(/case\s+runtimeMcp\.(MCP_TOOL_[A-Z0-9_]+)\s*:/g)) {
      const toolName = runtimeMcpConstants.get(m[1]);
      if (toolName && contractNames.has(toolName)) dispatched.add(toolName);
    }
  }
  return dispatched;
}
export function extractMcpContractTools(): Set<string> {
  if (!exists("contracts/mcp")) return new Set();
  const files = listDir("contracts/mcp").filter((f) => f.endsWith(".json"));
  return new Set(files.map((f) => f.replace(/\.json$/, "")));
}

export function cmdMcpTools(): number {
  const runtime = extractMcpRuntimeTools();
  const contracts = extractMcpContractTools();

  header("MCP tool surface");

  section(`runtime — src/transport/mcp/*.ts (${runtime.size})`);
  for (const t of [...runtime].sort()) bullet(t);

  section(`contracts — contracts/mcp/*.json (${contracts.size})`);
  for (const t of [...contracts].sort()) bullet(t);

  const runtimeOnly = diffSets(runtime, contracts);
  const contractsOnly = diffSets(contracts, runtime);

  section(`in runtime but NOT in contracts (${runtimeOnly.length})`);
  if (runtimeOnly.length === 0) bullet("(none)");
  else for (const t of runtimeOnly) bullet(t);

  section(`in contracts but NOT in runtime (${contractsOnly.length})`);
  if (contractsOnly.length === 0) bullet("(none)");
  else for (const t of contractsOnly) bullet(t);

  console.log();
  return 0;
}

// ─── Event-type vocabulary ────────────────────────────────────────────

export function findEventTypeVocabularySites(): {
  readonly declarationSites: string[];
  readonly inlineEnumSites: string[];
} {
  const declarationSites: string[] = [];
  const inlineEnumSites: string[] = [];
  for (const file of listFilesRecursively("src")) {
    if (!file.endsWith(".ts")) continue;
    const source = read(file);
    if (/const SUPPORTED_EVENT_TYPES\s*=/.test(source)) declarationSites.push(file);
    if (/"note"[\s\S]{0,300}"task_fail"/.test(source)) inlineEnumSites.push(file);
  }
  return { declarationSites, inlineEnumSites };
}

export function cmdVocabulary(): number {
  header("Event-type vocabulary");

  const { declarationSites, inlineEnumSites } = findEventTypeVocabularySites();

  // Deduplicate: a file that appears in both sets is a declaration, not
  // a separate inline copy.
  const declSet = new Set(declarationSites);
  const trueInlineSites = inlineEnumSites.filter((f) => !declSet.has(f));

  section(`declaration sites (${declarationSites.length})`);
  if (declarationSites.length === 0) bullet("(none)");
  else for (const f of declarationSites) bullet(f);

  section(`inline enum sites — excluding declaration sites (${trueInlineSites.length})`);
  if (trueInlineSites.length === 0) bullet("(none)");
  else for (const f of trueInlineSites) bullet(f);

  section("schemas — runtime-owned contracts/event-schemas/");
  const schemaDir = "contracts/event-schemas";
  const runtimeSchemas = exists(schemaDir)
    ? listDir(schemaDir).filter((file) => file.endsWith(".json")).sort()
    : [];
  if (runtimeSchemas.length === 0) bullet("(directory missing)");
  else for (const s of runtimeSchemas) bullet(s);

  section("schemas — package-backed platform audit-events/");
  try {
    const platformSchemas = listPlatformAuditEventContractAssets()
      .map((asset) => {
        resolvePlatformContractAsset(asset.relativePath);
        return asset.relativePath.slice("audit-events/".length);
      })
      .sort();
    if (platformSchemas.length === 0) bullet("(directory missing)");
    else for (const s of platformSchemas) bullet(s);
  } catch (error) {
    bullet((error as Error).message);
  }

  section("diagnostic");
  const duplicated =
    declarationSites.length > 1 || trueInlineSites.length > 0;
  if (duplicated) {
    bullet(
      "vocabulary is duplicated across files — see M3 in docs/archive/reviews/issues/",
    );
  } else {
    bullet("vocabulary has a single source");
  }

  console.log();
  return 0;
}

// ─── Issue lookup ─────────────────────────────────────────────────────
