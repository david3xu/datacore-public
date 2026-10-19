import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";

const PLATFORM_CONTRACTS_ROOT_ENV = "DATACORE_PLATFORM_CONTRACTS_ROOT";

const PLATFORM_AUTH_CONTRACT_PATH = "auth/_auth.json";

const PLATFORM_AUDIT_EVENT_SCHEMA_FILES = [
  "audit-events/coordination_claimed.json",
  "audit-events/coordination_dispatch_requested.json",
  "audit-events/coordination_dispatched.json",
  "audit-events/coordination_escalated.json",
  "audit-events/coordination_failed.json",
  "audit-events/coordination_recovered.json",
  "audit-events/gateway_policy_denied.json",
  "audit-events/gateway_redaction_applied.json",
  "audit-events/gateway_request_recorded.json",
  "audit-events/gateway_usage_recorded.json",
] as const;

export interface PlatformContractAsset {
  readonly kind: "auth" | "audit-event";
  readonly relativePath: string;
  readonly schemaKeys: readonly string[];
}

function packageRoot(): string | null {
  let cursor = dirname(fileURLToPath(import.meta.url));

  for (;;) {
    const manifestPath = resolvePath(cursor, "package.json");
    if (existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
          readonly name?: string;
        };
        if (manifest.name === "@datacore/platform-contracts") {
          return cursor;
        }
      } catch {
        // Ignore malformed manifests and keep walking upward.
      }
    }

    const parent = resolvePath(cursor, "..");
    if (parent === cursor) {
      return null;
    }
    cursor = parent;
  }
}

function compiledRoot(): string {
  return dirname(process.execPath);
}

function uniqueCandidates(values: readonly (string | null)[]): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    out.push(value);
  }
  return out;
}

function contractRootCandidates(): readonly string[] {
  const runtimeRoot = process.env.DATACORE_RUNTIME_ROOT;
  const explicitRoot = process.env[PLATFORM_CONTRACTS_ROOT_ENV];
  const pkgRoot = packageRoot();
  const runtimeCandidates = runtimeRoot
    ? [
        resolvePath(runtimeRoot, "packages", "platform-contracts", "contracts"),
        resolvePath(runtimeRoot, "..", "packages", "platform-contracts", "contracts"),
        resolvePath(runtimeRoot, "..", "..", "packages", "platform-contracts", "contracts"),
      ]
    : [];
  const compiledContractsRoot = compiledRoot();
  const compiledCandidates = [
    resolvePath(compiledContractsRoot, "packages", "platform-contracts", "contracts"),
    resolvePath(compiledContractsRoot, "..", "packages", "platform-contracts", "contracts"),
    resolvePath(compiledContractsRoot, "..", "..", "packages", "platform-contracts", "contracts"),
  ];

  return uniqueCandidates([
    explicitRoot ?? null,
    pkgRoot ? resolvePath(pkgRoot, "contracts") : null,
    ...runtimeCandidates,
    ...compiledCandidates,
  ]);
}

function schemaKeysForPlatformContract(
  relativePath: string,
): readonly string[] {
  if (relativePath === PLATFORM_AUTH_CONTRACT_PATH) {
    return [PLATFORM_AUTH_CONTRACT_PATH, "http/_auth.json"];
  }

  if (relativePath.startsWith("audit-events/")) {
    const file = relativePath.slice(relativePath.lastIndexOf("/") + 1);
    return [relativePath, `event-schemas/${file}`];
  }

  return [relativePath];
}

const PLATFORM_CONTRACT_ASSETS: readonly PlatformContractAsset[] = [
  {
    kind: "auth",
    relativePath: PLATFORM_AUTH_CONTRACT_PATH,
    schemaKeys: schemaKeysForPlatformContract(PLATFORM_AUTH_CONTRACT_PATH),
  },
  ...PLATFORM_AUDIT_EVENT_SCHEMA_FILES.map((relativePath) => ({
    kind: "audit-event" as const,
    relativePath,
    schemaKeys: schemaKeysForPlatformContract(relativePath),
  })),
];

export function listPlatformContractAssets(): readonly PlatformContractAsset[] {
  return PLATFORM_CONTRACT_ASSETS;
}

export function listPlatformAuditEventContractAssets(): readonly PlatformContractAsset[] {
  return PLATFORM_CONTRACT_ASSETS.filter(
    (asset) => asset.kind === "audit-event",
  );
}

function resolvePlatformContractsRoot(): string {
  const candidates = contractRootCandidates();
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Platform contract root is missing. Checked: ${candidates.join(", ")}`,
  );
}

export function resolvePlatformContractAsset(relativePath: string): string {
  const path = resolvePath(resolvePlatformContractsRoot(), relativePath);
  if (!existsSync(path)) {
    throw new Error(`Platform contract asset "${relativePath}" is missing at ${path}.`);
  }
  return path;
}

export function readPlatformContractAsset(relativePath: string): string {
  return readFileSync(resolvePlatformContractAsset(relativePath), "utf8");
}
