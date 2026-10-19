import { describe, expect, test } from "bun:test";

const BYTE_SCALE = 1024;
const DECIMAL_PRECISION = 1;
const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;
const ZERO_BYTES = "0 B";

function formatBytes(n: number): string {
  if (n === 0) {
    return ZERO_BYTES;
  }

  let value = n;
  let unitIndex = 0;
  const maxUnitIndex = UNITS.length - 1;

  while (value >= BYTE_SCALE && unitIndex < maxUnitIndex) {
    value /= BYTE_SCALE;
    unitIndex += 1;
  }

  return `${value.toFixed(DECIMAL_PRECISION)} ${UNITS[unitIndex]}`;
}

describe("formatBytes (fixture)", () => {
  test("returns the zero-byte literal for n=0", () => {
    expect(formatBytes(0)).toBe("0 B");
  });

  test("renders sub-kilobyte values in bytes with one decimal", () => {
    expect(formatBytes(512)).toBe("512.0 B");
  });

  test("scales 1024 into one kilobyte (boundary case from the user request)", () => {
    expect(formatBytes(1024)).toBe("1.0 KB");
  });

  test("scales 1_500_000 into 1.4 MB (rounded example from the user request)", () => {
    expect(formatBytes(1_500_000)).toBe("1.4 MB");
  });

  test("scales gigabyte-range values", () => {
    expect(formatBytes(2 * 1024 ** 3)).toBe("2.0 GB");
  });

  test("scales terabyte-range values", () => {
    expect(formatBytes(3 * 1024 ** 4)).toBe("3.0 TB");
  });

  test("caps the unit at TB for petabyte-scale inputs", () => {
    expect(formatBytes(5 * 1024 ** 5)).toBe("5120.0 TB");
  });
});
