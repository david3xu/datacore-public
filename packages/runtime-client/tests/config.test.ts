import { describe, expect, test } from "bun:test";

import {
  parseAbsoluteHttpUrl,
  parseRuntimeUrl,
  readOptionalPositiveInteger,
  readRequiredConfigString,
} from "../src/config.ts";
import { ConfigurationError } from "../src/errors.ts";

describe("Runtime client URL configuration", () => {
  test("parses and normalizes absolute HTTP URLs", () => {
    expect(parseAbsoluteHttpUrl("https://provider.example/v1/", "PROVIDER_URL")).toBe(
      "https://provider.example/v1",
    );
  });

  test("uses the supplied setting key for invalid absolute URLs", () => {
    expect(() => parseAbsoluteHttpUrl("not a URL", "PROVIDER_URL")).toThrowError(
      new ConfigurationError("PROVIDER_URL must be a valid absolute URL."),
    );
  });

  test("restricts URLs to HTTP and HTTPS", () => {
    expect(() => parseAbsoluteHttpUrl("ftp://provider.example", "PROVIDER_URL")).toThrowError(
      new ConfigurationError("PROVIDER_URL must use http or https."),
    );
  });

  test("preserves the Runtime-specific setting key adapter", () => {
    expect(() => parseRuntimeUrl("not a URL")).toThrowError(
      new ConfigurationError("DATACORE_RUNTIME_URL must be a valid absolute URL."),
    );
  });

  test("reads required strings with trimming and setting-specific errors", () => {
    expect(readRequiredConfigString({ VALUE: " runtime-token " }, "VALUE")).toBe("runtime-token");
    expect(() => readRequiredConfigString({ VALUE: "   " }, "VALUE")).toThrowError(
      new ConfigurationError("VALUE is required."),
    );
  });

  test("reads optional positive integers with defaults and key-specific errors", () => {
    expect(readOptionalPositiveInteger({ VALUE: " 12 " }, "VALUE", 4)).toBe(12);
    expect(readOptionalPositiveInteger({}, "VALUE", 4)).toBe(4);
    expect(readOptionalPositiveInteger({ VALUE: " " }, "VALUE", 4)).toBe(4);
    for (const value of ["0", "-1", "1.5", "invalid"]) {
      expect(() => readOptionalPositiveInteger({ VALUE: value }, "VALUE", 4)).toThrowError(
        new ConfigurationError("VALUE must be a positive integer."),
      );
    }
  });
});
