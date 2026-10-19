import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import {
  listPlatformAuditEventContractAssets,
  listPlatformContractAssets,
  readPlatformContractAsset,
  resolvePlatformContractAsset,
} from "../assets.ts";

const CONTRACTS_ROOT = join(import.meta.dir, "..", "contracts");
const AUTH_CONTRACT_PATH = "auth/_auth.json";
const CONTRACTS_ROOT_ENV = "DATACORE_PLATFORM_CONTRACTS_ROOT";

describe("@datacore/platform-contracts", () => {
  test("lists the supported auth and audit-event assets", () => {
    const assets = listPlatformContractAssets();

    expect(assets).toHaveLength(11);
    expect(assets[0]).toEqual({
      kind: "auth",
      relativePath: AUTH_CONTRACT_PATH,
      schemaKeys: ["auth/_auth.json", "http/_auth.json"],
    });
    expect(listPlatformAuditEventContractAssets()).toHaveLength(10);
  });

  test("resolves and reads contract assets from the explicit package contracts root", () => {
    const previousRoot = process.env[CONTRACTS_ROOT_ENV];
    process.env[CONTRACTS_ROOT_ENV] = CONTRACTS_ROOT;

    try {
      const authPath = resolvePlatformContractAsset(AUTH_CONTRACT_PATH);
      const authBody = readPlatformContractAsset(AUTH_CONTRACT_PATH);

      expect(authPath).toBe(join(CONTRACTS_ROOT, AUTH_CONTRACT_PATH));
      expect(authBody).toContain("\"title\": \"Datacore HTTP authentication contract\"");
    } finally {
      if (previousRoot === undefined) {
        delete process.env[CONTRACTS_ROOT_ENV];
      } else {
        process.env[CONTRACTS_ROOT_ENV] = previousRoot;
      }
    }
  });

  test("derives the published schema keys for auth and audit-event assets", () => {
    const gatewayUsageAsset = listPlatformContractAssets().find(
      (asset) => asset.relativePath === "audit-events/gateway_usage_recorded.json",
    );
    expect(gatewayUsageAsset?.schemaKeys).toEqual([
      "audit-events/gateway_usage_recorded.json",
      "event-schemas/gateway_usage_recorded.json",
    ]);
  });
});
