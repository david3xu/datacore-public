export class GatewayHttpError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;
  readonly status: number;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "GatewayHttpError";
    this.code = code;
    this.details = details;
    this.status = status;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
