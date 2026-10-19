import {
  isPlanningLedgerStatus,
  readOptionalString,
  type PlanningLedgerStatus,
} from "@datacore/lifecycle-vocabulary";

import { ConfigurationError } from "../../platform/errors/index.js";

export function readRequiredString(value: unknown, field: string): string {
  const normalized = readOptionalString(value);
  if (!normalized) {
    throw new ConfigurationError(`Field "${field}" is required.`, 422, { field });
  }

  return normalized;
}

export function readRevision(value: unknown): number {
  if (!Number.isInteger(value) || typeof value !== "number" || value < 1) {
    throw new ConfigurationError('Field "context.revision" must be a positive integer.', 422, {
      field: "context.revision",
    });
  }

  return value;
}

export function readLedgerStatus(value: unknown): PlanningLedgerStatus | undefined {
  const normalized = readOptionalString(value);
  if (!normalized) {
    return undefined;
  }

  if (!isPlanningLedgerStatus(normalized)) {
    throw new ConfigurationError('Field "context.ledger_status" is not supported.', 422, {
      field: "context.ledger_status",
    });
  }

  return normalized;
}

export function readStringArray(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  return value
    .map((entry) => readOptionalString(entry))
    .filter((entry): entry is string => entry !== undefined);
}
