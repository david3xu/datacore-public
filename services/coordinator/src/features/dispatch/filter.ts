import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import { createHash } from "node:crypto";

import { isJsonObject, type JsonObject } from "@datacore/runtime-client/coordinator-contracts";
import { ConfigurationError } from "@datacore/runtime-client";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import type { RuntimeTask } from "../../runtime/client.js";

/**
 * Dispatch filter rules narrow Coordinator's candidate task list before
 * the existing client-side runnable-status check in
 * `/runtime-client/coordinator`. The rules are deploy-time
 * data, not application code, and are loaded from a JSON document at the
 * path named by `DATACORE_DISPATCH_FILTER_PATH`.
 *
 * See ADR 0016 for the decision shape and rationale.
 *
 * Behaviour:
 *
 * - When the env var is unset, no filter is applied. The effective
 *   behaviour is bit-identical to the pre-ADR-0016 codebase.
 * - When the env var is set, the document is parsed at startup,
 *   validated against the rule shape, and reduced into a single
 *   predicate evaluated for every poll tick.
 * - Rules are joined by AND. A task passes only when every rule matches.
 *
 * Supported v1 fields (a strict subset of `RuntimeTask`):
 *   project, status, assigned_to, task_type, task_id
 *
 * Supported v1 operators:
 *   equals, not_equals, is_one_of, is_not_one_of
 */

const SUPPORTED_FIELDS = [
  "project",
  "status",
  "assigned_to",
  "task_type",
  "task_id",
] as const;

type SupportedField = (typeof SUPPORTED_FIELDS)[number];

const SUPPORTED_OPERATORS = [
  "equals",
  "not_equals",
  "is_one_of",
  "is_not_one_of",
] as const;

type SupportedOperator = (typeof SUPPORTED_OPERATORS)[number];

const SUPPORTED_FIELD_SET: ReadonlySet<string> = new Set(SUPPORTED_FIELDS);
const SUPPORTED_OPERATOR_SET: ReadonlySet<string> = new Set(SUPPORTED_OPERATORS);

type DispatchFilterClause =
  | {
      readonly field: SupportedField;
      readonly operator: "equals" | "not_equals";
      readonly value: string;
    }
  | {
      readonly field: SupportedField;
      readonly operator: "is_one_of" | "is_not_one_of";
      readonly value: readonly string[];
    };

export interface DispatchFilter {
  readonly clauses: readonly DispatchFilterClause[];
  readonly contentHash: string;
  readonly sourcePath: string;
}

function isSupportedField(value: string): value is SupportedField {
  return SUPPORTED_FIELD_SET.has(value);
}

function isSupportedOperator(value: string): value is SupportedOperator {
  return SUPPORTED_OPERATOR_SET.has(value);
}

function readField(value: unknown): SupportedField {
  if (typeof value !== "string" || !value.trim()) {
    throw new ConfigurationError(
      `Dispatch filter clause field must be a non-empty string. ` +
        `Supported fields: ${SUPPORTED_FIELDS.join(", ")}.`,
    );
  }
  const normalized = value.trim();
  if (!isSupportedField(normalized)) {
    throw new ConfigurationError(
      `Dispatch filter field "${normalized}" is not supported. ` +
        `Supported fields: ${SUPPORTED_FIELDS.join(", ")}.`,
    );
  }
  return normalized;
}

function readOperator(value: unknown): SupportedOperator {
  if (typeof value !== "string" || !value.trim()) {
    throw new ConfigurationError(
      `Dispatch filter clause operator must be a non-empty string. ` +
        `Supported operators: ${SUPPORTED_OPERATORS.join(", ")}.`,
    );
  }
  const normalized = value.trim();
  if (!isSupportedOperator(normalized)) {
    throw new ConfigurationError(
      `Dispatch filter operator "${normalized}" is not supported. ` +
        `Supported operators: ${SUPPORTED_OPERATORS.join(", ")}.`,
    );
  }
  return normalized;
}

function readScalarValue(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new ConfigurationError(
      'Dispatch filter scalar operator value must be a non-empty string.',
    );
  }
  return value.trim();
}

function readArrayValue(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ConfigurationError(
      'Dispatch filter array operator value must be a non-empty array of strings.',
    );
  }
  return value.map((entry, index) => {
    if (typeof entry !== "string" || !entry.trim()) {
      throw new ConfigurationError(
        `Dispatch filter array operator value entry [${index}] must be a non-empty string.`,
      );
    }
    return entry.trim();
  });
}

function normalizeClause(raw: JsonObject): DispatchFilterClause {
  const field = readField(raw.field);
  const operator = readOperator(raw.operator);
  switch (operator) {
    case "equals":
    case "not_equals":
      return { field, operator, value: readScalarValue(raw.value) };
    case "is_one_of":
    case "is_not_one_of":
      return { field, operator, value: readArrayValue(raw.value) };
  }
}

function readTaskField(task: RuntimeTask, field: SupportedField): string | undefined {
  switch (field) {
    case "project":
      return task.project;
    case "status":
      return task.status;
    case "assigned_to":
      return task.assigned_to;
    case "task_type":
      return task.task_type;
    case "task_id":
      return task.task_id;
  }
}

function clauseMatches(clause: DispatchFilterClause, task: RuntimeTask): boolean {
  const taskValue = readTaskField(task, clause.field);

  switch (clause.operator) {
    case "equals":
      return taskValue !== undefined && taskValue === clause.value;
    case "not_equals":
      // Treat a missing field as "does not equal" for not_equals semantics.
      return taskValue === undefined || taskValue !== clause.value;
    case "is_one_of":
      return taskValue !== undefined && clause.value.includes(taskValue);
    case "is_not_one_of":
      return (
        taskValue === undefined ||
        !clause.value.includes(taskValue)
      );
  }
}

/**
 * Build the predicate that `RuntimeClient.listRunnableTasks` applies. A task
 * passes only when every clause in the rule set matches (AND semantics).
 */
export function buildDispatchFilterPredicate(
  filter: DispatchFilter,
): (task: RuntimeTask) => boolean {
  if (filter.clauses.length === 0) {
    // Defensive: an empty rule set always matches; matches the no-filter case.
    return () => true;
  }
  return (task) => filter.clauses.every((clause) => clauseMatches(clause, task));
}

/**
 * Load and validate the filter rule set from a JSON document on disk.
 *
 * On any failure (missing file, invalid JSON, schema violation), this throws
 * `ConfigurationError` so the failure surfaces at coordinator startup rather
 * than producing silent dispatch starvation later.
 */
export function loadDispatchFilter(configPath: string): DispatchFilter {
  const resolvedPath = resolvePath(configPath);

  let raw: string;
  try {
    raw = readFileSync(resolvedPath, "utf8");
  } catch (error) {
    const detail = errorMessageOrFallback(error, "unknown read failure");
    throw new ConfigurationError(
      `Failed to read dispatch filter config "${resolvedPath}": ${detail}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const detail = errorMessageOrFallback(error, "unknown parse failure");
    throw new ConfigurationError(
      `Dispatch filter config "${resolvedPath}" is not valid JSON: ${detail}`,
    );
  }

  if (!isJsonObject(parsed)) {
    throw new ConfigurationError(
      `Dispatch filter config "${resolvedPath}" must be a JSON object with a "rules" array.`,
    );
  }

  const rules = parsed.rules;
  if (!Array.isArray(rules)) {
    throw new ConfigurationError(
      `Dispatch filter config "${resolvedPath}" must declare a "rules" array.`,
    );
  }

  const clauses = rules.map((entry, index) => {
    if (!isJsonObject(entry)) {
      throw new ConfigurationError(
        `Dispatch filter rule [${index}] must be a JSON object with "field", "operator", and "value".`,
      );
    }
    return normalizeClause(entry);
  });

  // Content hash gives operators a stable identity for the active rule set
  // they can correlate against per-tick log lines.
  const contentHash = createHash("sha256")
    .update(JSON.stringify({ rules: clauses }))
    .digest("hex")
    .slice(0, 12);

  return {
    clauses,
    contentHash,
    sourcePath: resolvedPath,
  };
}
