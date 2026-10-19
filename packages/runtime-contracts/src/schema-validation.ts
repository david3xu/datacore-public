import Ajv2020 from "ajv/dist/2020.js";
import type { ErrorObject } from "ajv";

export interface SchemaAsset {
  readonly fallbackId: string;
  readonly schema: Record<string, unknown>;
  readonly schemaKeys: readonly string[];
}

export interface SchemaValidationError {
  readonly path: string;
  readonly message: string;
  readonly detail?: Record<string, unknown>;
}

export interface SchemaRegistry {
  has(schemaKey: string): boolean;
  validateAgainst(schemaKey: string, value: unknown): SchemaValidationError[];
}

function errorPath(error: ErrorObject): string {
  if (
    error.keyword === "required" &&
    typeof error.params.missingProperty === "string"
  ) {
    return `${error.instancePath}/${error.params.missingProperty}`;
  }
  if (
    error.keyword === "additionalProperties" &&
    typeof error.params.additionalProperty === "string"
  ) {
    return `${error.instancePath}/${error.params.additionalProperty}`;
  }
  return error.instancePath;
}

export function createSchemaValidator(): Ajv2020 {
  return new Ajv2020({
    allErrors: true,
    allowUnionTypes: true,
    strict: false,
    validateFormats: false,
  });
}

export function createSchemaRegistry(
  assets: readonly SchemaAsset[],
): SchemaRegistry {
  const validator = createSchemaValidator();
  const idByKey = new Map<string, string>();
  const keys = new Set<string>();

  for (const asset of assets) {
    const id =
      typeof asset.schema.$id === "string" && asset.schema.$id.length > 0
        ? asset.schema.$id
        : asset.fallbackId;
    validator.addSchema(asset.schema, id);
    for (const key of asset.schemaKeys) {
      idByKey.set(key, id);
      keys.add(key);
    }
  }

  return {
    has(schemaKey: string): boolean {
      return keys.has(schemaKey);
    },

    validateAgainst(schemaKey: string, value: unknown): SchemaValidationError[] {
      const id = idByKey.get(schemaKey);
      if (!id) {
        return [
          {
            path: "",
            message: `Unknown schema key "${schemaKey}".`,
            detail: { schemaKey },
          },
        ];
      }
      const validate = validator.getSchema(id);
      if (!validate) {
        return [
          {
            path: "",
            message: `Schema "${schemaKey}" failed to compile.`,
            detail: { schemaKey },
          },
        ];
      }
      if (validate(value)) return [];
      return (validate.errors ?? []).map((error) => ({
        path: errorPath(error),
        message: error.message ?? `Schema violation: ${error.keyword}`,
        detail: { keyword: error.keyword, ...error.params },
      }));
    },
  };
}
