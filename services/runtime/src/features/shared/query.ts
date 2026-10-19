import { ConfigurationError } from "../../platform/errors/index.js";

export interface ProjectScope {
  readonly label: string;
  readonly projects: readonly string[] | null;
}

interface IntegerOptions {
  readonly defaultValue: number;
  readonly maxValue: number;
  readonly parameter: string;
}

export function parseOptionalIntegerQueryParameter(
  rawValue: string | null,
  parameter: string,
): number | undefined {
  if (rawValue === null || rawValue.trim() === "") {
    return undefined;
  }

  const normalized = rawValue.trim();
  if (!/^\d+$/.test(normalized)) {
    throw new ConfigurationError(`"${parameter}" must be an integer.`, 422, {
      parameter,
      value: rawValue,
    });
  }

  return Number.parseInt(normalized, 10);
}

export function normalizeBoundedInteger(
  value: number | undefined,
  options: IntegerOptions,
): number {
  if (value === undefined) {
    return options.defaultValue;
  }

  if (!Number.isInteger(value) || value < 1 || value > options.maxValue) {
    throw new ConfigurationError(
      `"${options.parameter}" must be an integer between 1 and ${options.maxValue}.`,
      422,
      {
        parameter: options.parameter,
        value,
      },
    );
  }

  return value;
}

export function normalizeQueryTimestamp(
  value: string | undefined,
  parameter: "since" | "until",
): string | undefined {
  if (!value) {
    return undefined;
  }

  const parsedValue = Date.parse(value);
  if (Number.isNaN(parsedValue)) {
    throw new ConfigurationError(
      `"${parameter}" must be an ISO-8601 timestamp.`,
      422,
      {
        parameter,
        value,
      },
    );
  }

  return new Date(parsedValue).toISOString();
}

export function resolveProjectScope(
  project: string | undefined,
): ProjectScope {
  if (!project) {
    throw new ConfigurationError('"project" is required.', 422, {
      parameter: "project",
    });
  }

  const normalizedProject = project.trim();
  if (!normalizedProject) {
    throw new ConfigurationError('"project" must be a non-empty string.', 422, {
      parameter: "project",
    });
  }

  if (normalizedProject === "*") {
    return {
      label: "*",
      projects: null,
    };
  }

  const projects = normalizedProject
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  if (projects.length === 0) {
    throw new ConfigurationError('"project" must be a non-empty string.', 422, {
      parameter: "project",
    });
  }

  return {
    label: projects.join(","),
    projects,
  };
}
