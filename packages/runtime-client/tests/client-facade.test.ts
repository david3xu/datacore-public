import { describe, expect, test } from "bun:test";
import {
  ConfigurationError,
  RuntimeClientError,
} from "@datacore/runtime-client/errors";

describe("@datacore/runtime-client Runtime client error facade", () => {
test("exports shared Runtime client error types", () => {
    const configurationError = new ConfigurationError("Missing Runtime URL.");
    const error = new RuntimeClientError("Failed to reach Runtime.", 503, {
      detail: { retryable: false },
      errorClass: "RuntimeUnavailable",
    });

    expect(configurationError).toBeInstanceOf(Error);
    expect(configurationError.name).toBe("ConfigurationError");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("RuntimeClientError");
    expect(error.detail).toEqual({ retryable: false });
    expect(error.errorClass).toBe("RuntimeUnavailable");
    expect(error.status).toBe(503);
  });
});
