import type { ErrorObject, ValidateFunction } from "ajv";

import { ConfigurationError } from "../errors/index.js";

export type JsonSchema = Record<string, unknown>;

function dotPathFromInstancePath(instancePath: string): string | undefined {
  if (!instancePath) {
    return undefined;
  }

  return instancePath
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"))
    .join(".");
}

function joinFieldPath(
  instancePath: string,
  propertyName: string | undefined,
): string | undefined {
  const basePath = dotPathFromInstancePath(instancePath);
  if (!propertyName) {
    return basePath;
  }

  return basePath ? `${basePath}.${propertyName}` : propertyName;
}

function schemaErrorField(error: ErrorObject): string | undefined {
  if (error.keyword === "required") {
    const missingProperty =
      typeof error.params.missingProperty === "string"
        ? error.params.missingProperty
        : undefined;
    return joinFieldPath(error.instancePath, missingProperty);
  }

  if (error.keyword === "additionalProperties") {
    const additionalProperty =
      typeof error.params.additionalProperty === "string"
        ? error.params.additionalProperty
        : undefined;
    return joinFieldPath(error.instancePath, additionalProperty);
  }

  return dotPathFromInstancePath(error.instancePath);
}

function schemaErrorMessage(error: ErrorObject, field: string | undefined): string {
  if (error.keyword === "required" && field) {
    return `Field "${field}" is required.`;
  }

  if (error.keyword === "additionalProperties" && field) {
    return `Field "${field}" is not allowed.`;
  }

  if (error.keyword === "enum" && field) {
    return `Field "${field}" must be one of the published allowed values.`;
  }

  if (error.keyword === "type" && field) {
    const expectedType =
      typeof error.params.type === "string" ? error.params.type : "the expected type";
    return `Field "${field}" must be ${expectedType}.`;
  }

  if (error.keyword === "minLength" && field) {
    return `Field "${field}" must not be empty.`;
  }

  if (error.keyword === "minimum" && field) {
    return `Field "${field}" is below the allowed minimum.`;
  }

  if (error.keyword === "maximum" && field) {
    return `Field "${field}" exceeds the allowed maximum.`;
  }

  return error.message ?? "Payload does not match the published schema.";
}

export function assertSchema(
  validate: ValidateFunction<unknown>,
  value: unknown,
  fallbackMessage: string,
): void {
  if (validate(value)) {
    return;
  }

  const error = validate.errors?.[0];
  const field = error ? schemaErrorField(error) : undefined;
  const message = error ? schemaErrorMessage(error, field) : fallbackMessage;

  throw new ConfigurationError(message, 422, {
    field,
    schema_error: error?.keyword,
  });
}
