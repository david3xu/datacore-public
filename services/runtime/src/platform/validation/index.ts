/**
 * Validation service for payloads against published JSON Schemas.
 *
 * Backed by Ajv — same engine the MCP tool-contract path already uses —
 * so the whole runtime sees schema violations through a single library.
 * This file is the adapter that exposes the Ajv instance through the
 * project's `ValidationService` shape, keeping callers in
 * `envelope.ts`, `features/context/handlers.ts`, and anywhere else
 * stable across the consolidation that closes slice 7.
 *
 * Public API (unchanged from the prior hand-rolled implementation):
 *
 *   const validation = createValidationService();
 *   const errors = validation.validateAgainst("event-schemas/note.json", payload);
 *   if (errors.length > 0) throw new ConfigurationError(...);
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { resolve as resolvePath } from "node:path";

import { createSharedSchemaAssets } from "@datacore/runtime-contracts/schema-assets";
import {
  createSchemaRegistry,
  type SchemaRegistry,
  type SchemaAsset,
  type SchemaValidationError,
} from "@datacore/runtime-contracts/schema-validation";

import { ConfigurationError } from "../errors/index.js";
import { resolveRuntimeAsset } from "../runtime-assets.js";

export type ValidationError = SchemaValidationError;
export type ValidationService = SchemaRegistry;

type ValidationFieldPathFormat = "dotted" | "json-pointer";

interface SchemaValidationConfigurationErrorOptions {
  readonly extraDetail?: Record<string, unknown>;
  readonly fieldPathFormat?: ValidationFieldPathFormat;
}

export function firstSchemaValidationError(
  errors: readonly ValidationError[],
): ValidationError {
  return errors[0] ?? { path: "", message: "Validation failed." };
}

export function validationFieldFromPath(
  path: string,
  format: ValidationFieldPathFormat = "dotted",
): string | undefined {
  if (format === "json-pointer") return path;
  if (!path) return undefined;
  return path.replace(/^\//, "").replace(/\//g, ".");
}

export function toSchemaValidationConfigurationError(
  errors: readonly ValidationError[],
  options: SchemaValidationConfigurationErrorOptions = {},
): ConfigurationError {
  const primary = firstSchemaValidationError(errors);
  return new ConfigurationError(primary.message, 422, {
    field: validationFieldFromPath(primary.path, options.fieldPathFormat),
    errors: errors.map((error) => ({
      path: error.path,
      message: error.message,
      ...(error.detail ?? {}),
    })),
    ...(options.extraDetail ?? {}),
  });
}

let validationService: ValidationService | undefined;

function contractsDir(): string {
  return resolveRuntimeAsset(import.meta.url, "contracts");
}

function listJsonFiles(
  dir: string,
  rel = "",
): readonly { readonly key: string; readonly filePath: string }[] {
  const out: { key: string; filePath: string }[] = [];
  for (const entry of readdirSync(dir)) {
    const abs = resolvePath(dir, entry);
    const childRel = rel ? `${rel}/${entry}` : entry;
    if (statSync(abs).isDirectory()) {
      out.push(
        ...(listJsonFiles(abs, childRel) as { key: string; filePath: string }[]),
      );
    } else if (entry.endsWith(".json")) {
      out.push({ key: childRel, filePath: abs });
    }
  }
  return out;
}

export function createValidationService(): ValidationService {
  if (validationService) return validationService;

  const assets: SchemaAsset[] = [];

  for (const { key, filePath } of listJsonFiles(contractsDir())) {
    if (key.startsWith("http/_generated/") || key.startsWith("event-schemas/")) {
      continue;
    }
    assets.push({
      fallbackId: `contracts/${key}`,
      schema: JSON.parse(readFileSync(filePath, "utf8")) as Record<string, unknown>,
      schemaKeys: [key],
    });
  }

  assets.push(...createSharedSchemaAssets());

  validationService = Object.freeze(createSchemaRegistry(assets));
  return validationService;
}
