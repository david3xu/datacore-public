import { formatIsoTimestampSeconds } from "@datacore/workspace-tooling/time";

export function utcNow(): string {
  return formatIsoTimestampSeconds(new Date()).replace(/Z$/u, "+00:00");
}

export function timestamp(date = new Date()): string {
  return formatIsoTimestampSeconds(date).replace(/[-:]/g, "");
}

export function compactRunId(): string {
  return timestamp().replace(/[TZ]/gu, "");
}
