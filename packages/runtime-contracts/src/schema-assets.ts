import {
  listPlatformContractAssets,
  readPlatformContractAsset,
} from "@datacore/platform-contracts/assets";

import { RUNTIME_EVENT_SCHEMA_ASSETS } from "./event-schemas.ts";
import { asJsonObject } from "./json.ts";
import type { SchemaAsset } from "./schema-validation.ts";

/** Shared Runtime event and platform schemas used by Runtime and its mock. */
export function createSharedSchemaAssets(): SchemaAsset[] {
  return [
    ...Object.entries(RUNTIME_EVENT_SCHEMA_ASSETS).map(([key, schema]) => ({
      fallbackId: `contracts/${key}`,
      schema: asJsonObject(schema),
      schemaKeys: [key],
    })),
    ...listPlatformContractAssets().map((asset) => ({
      fallbackId: `contracts/${asset.relativePath}`,
      schema: asJsonObject(JSON.parse(readPlatformContractAsset(asset.relativePath))),
      schemaKeys: asset.schemaKeys,
    })),
  ];
}
