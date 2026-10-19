import { readPositiveInteger, readPositiveNumber } from "@datacore/lifecycle-vocabulary";

export function parsePositiveNumber(value: string, name: string): number {
  const parsed = readPositiveNumber(value);
  if (parsed === undefined) {
    throw new Error(`${name} must be a positive number; got "${value}".`);
  }
  return parsed;
}

export function parsePositiveInteger(value: string, name: string): number {
  const parsed = readPositiveInteger(value);
  if (parsed === undefined) {
    throw new Error(`${name} must be a positive integer; got "${value}".`);
  }
  return parsed;
}
