import { isJsonObject } from "@datacore/runtime-contracts/json";

type ErrorClass =
  | "configuration_error"
  | "transient_error"
  | "permanent_error";

interface DatacoreErrorOptions {
  detail?: Record<string, unknown>;
  status: number;
}

export class DatacoreError extends Error {
  readonly errorClass: ErrorClass;
  readonly detail?: Record<string, unknown>;
  readonly status: number;

  constructor(
    errorClass: ErrorClass,
    message: string,
    options: DatacoreErrorOptions,
  ) {
    super(message);
    this.name = new.target.name;
    Object.setPrototypeOf(this, new.target.prototype);
    this.errorClass = errorClass;
    this.detail = options.detail;
    this.status = options.status;
  }
}

export class ConfigurationError extends DatacoreError {
  constructor(
    message: string,
    status = 400,
    detail?: Record<string, unknown>,
  ) {
    super("configuration_error", message, { status, detail });
  }
}

export class TransientError extends DatacoreError {
  constructor(message: string, detail?: Record<string, unknown>) {
    super("transient_error", message, { status: 503, detail });
  }
}

export class PermanentError extends DatacoreError {
  constructor(
    message: string,
    status = 422,
    detail?: Record<string, unknown>,
  ) {
    super("permanent_error", message, { status, detail });
  }
}

function isErrorClass(value: unknown): value is ErrorClass {
  return (
    value === "configuration_error" ||
    value === "transient_error" ||
    value === "permanent_error"
  );
}

export function isDatacoreError(error: unknown): error is DatacoreError {
  if (error instanceof DatacoreError) {
    return true;
  }

  if (!(error instanceof Error)) {
    return false;
  }

  const candidate = error as Partial<DatacoreError>;
  return (
    isErrorClass(candidate.errorClass) &&
    typeof candidate.status === "number" &&
    Number.isInteger(candidate.status) &&
    (candidate.detail === undefined || isJsonObject(candidate.detail))
  );
}
