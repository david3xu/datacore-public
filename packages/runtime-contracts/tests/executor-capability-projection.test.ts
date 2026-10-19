import { describe, expect, test } from "bun:test";
import {
  DEFAULT_PROJECTION_MAX_AGE_SECONDS,
  DEFAULT_PROJECTION_PATH,
  PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY,
  PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY,
  PREFLIGHT_BLOCKED_REMEDIATION_STALE_PROJECTION,
  PREFLIGHT_STATUSES_ALL,
  PREFLIGHT_UNKNOWN_REASON_CONTRACT_MISMATCH,
  PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE,
  PREFLIGHT_UNKNOWN_REASON_MALFORMED,
  PREFLIGHT_UNKNOWN_REASON_MISSING,
  PREFLIGHT_UNKNOWN_REASON_NOT_CONFIGURED,
  PREFLIGHT_UNKNOWN_REASON_STALE,
  PREFLIGHT_UNKNOWN_REASON_UNREADABLE,
  PREFLIGHT_UNKNOWN_REMEDIATION_PROJECTION_UNAVAILABLE,
  PROJECTION_CONTRACT_V1,
  PROJECTION_FILE_RELATIVE,
  PROJECTION_MAX_AGE_ENV,
  PROJECTION_PATH_ENV,
} from "@datacore/runtime-contracts/executor-capability-projection";

describe("@datacore/runtime-contracts executor capability projection", () => {
test("exports canonical executor-capability projection vocabulary", () => {
    expect(PROJECTION_CONTRACT_V1).toBe("executor_capability_projection_v1");
    expect(DEFAULT_PROJECTION_PATH).toBe(
      "/var/lib/datacore/coordinator/executor-capability-projection.json",
    );
    expect(PROJECTION_FILE_RELATIVE).toBe("coordinator/executor-capability-projection.json");
    expect(PROJECTION_PATH_ENV).toBe("DATACORE_EXECUTOR_CAPABILITY_PROJECTION_PATH");
    expect(PROJECTION_MAX_AGE_ENV).toBe(
      "DATACORE_EXECUTOR_CAPABILITY_PROJECTION_MAX_AGE_SECONDS",
    );
    expect(DEFAULT_PROJECTION_MAX_AGE_SECONDS).toBe(86400);
    expect(PREFLIGHT_STATUSES_ALL).toEqual(["ok", "blocked", "unknown"]);
    expect(PREFLIGHT_UNKNOWN_REASON_NOT_CONFIGURED).toContain("path is not configured");
    expect(PREFLIGHT_UNKNOWN_REASON_MISSING).toContain("file not found");
    expect(PREFLIGHT_UNKNOWN_REASON_UNREADABLE).toContain("could not be read");
    expect(PREFLIGHT_UNKNOWN_REASON_MALFORMED).toContain("not valid JSON");
    expect(PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE).toContain("unexpected schema shape");
    expect(PREFLIGHT_UNKNOWN_REASON_CONTRACT_MISMATCH).toContain(
      "unsupported contract version",
    );
    expect(PREFLIGHT_UNKNOWN_REASON_STALE).toContain("stale beyond the freshness threshold");
    expect(PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY).toContain(
      "no executor profile",
    );
    expect(PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY).toContain(
      "restart Coordinator",
    );
    expect(PREFLIGHT_BLOCKED_REMEDIATION_STALE_PROJECTION).toContain(
      "projection_version advances",
    );
    expect(PREFLIGHT_UNKNOWN_REMEDIATION_PROJECTION_UNAVAILABLE).toContain(
      "projection path",
    );
  });
});
