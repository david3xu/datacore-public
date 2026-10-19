export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigurationError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class RuntimeClientError extends Error {
  readonly detail?: unknown;
  readonly errorClass?: string;
  readonly status?: number;

  constructor(
    message: string,
    status?: number,
    options: {
      readonly detail?: unknown;
      readonly errorClass?: string;
    } = {},
  ) {
    super(message);
    this.name = "RuntimeClientError";
    this.detail = options.detail;
    this.errorClass = options.errorClass;
    this.status = status;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
