import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-contracts/json";

export function readFrontDoorAction(value: unknown): string | undefined {
  if (typeof value === "string") {
    return readOptionalString(value);
  }
  return isJsonObject(value) ? readOptionalString(value.action) : undefined;
}
