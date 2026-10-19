import type { SurfaceCheck } from "./types";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function fail(surface: string, detail: string): SurfaceCheck {
  return { detail, ok: false, surface };
}

function pass(surface: string, detail: string): SurfaceCheck {
  return { detail, ok: true, surface };
}

export interface ReadySurfaceResult {
  readonly check: SurfaceCheck;
  /** null when the shape check itself failed, so there is nothing to cross-check. */
  readonly eventCount: number | null;
}

export function assertReadySurface(status: number, body: unknown): ReadySurfaceResult {
  const surface = "/ready";
  if (status !== 200) {
    return { check: fail(surface, `expected HTTP 200, got ${status}`), eventCount: null };
  }
  if (!isPlainObject(body) || !isNonNegativeInteger(body.event_count)) {
    return { check: fail(surface, "response missing a non-negative integer event_count"), eventCount: null };
  }
  if (body.event_count === 0) {
    return {
      check: fail(surface, "event_count is 0; target has no recoverable data"),
      eventCount: 0,
    };
  }
  return { check: pass(surface, `event_count=${body.event_count}`), eventCount: body.event_count };
}

export function assertEventsSurface(status: number, body: unknown): SurfaceCheck {
  const surface = "/api/v1/events";
  if (status !== 200) return fail(surface, `expected HTTP 200, got ${status}`);
  if (
    !isPlainObject(body) ||
    !isNonNegativeInteger(body.count) ||
    typeof body.project !== "string" ||
    !Array.isArray(body.events)
  ) {
    return fail(surface, "response did not match the {count, project, events} shape");
  }
  return pass(surface, `count=${body.count}`);
}

export function assertSearchSurface(status: number, body: unknown): SurfaceCheck {
  const surface = "/api/v1/search";
  if (status !== 200) return fail(surface, `expected HTTP 200, got ${status}`);
  if (
    !isPlainObject(body) ||
    !isNonNegativeInteger(body.count) ||
    typeof body.project !== "string" ||
    typeof body.query !== "string" ||
    typeof body.retrieval !== "string" ||
    !isPlainObject(body.read_model) ||
    !Array.isArray(body.results)
  ) {
    return fail(
      surface,
      "response did not match the {count, project, query, retrieval, read_model, results} shape",
    );
  }
  return pass(surface, `count=${body.count}`);
}

export function assertFactsSurface(status: number, body: unknown): SurfaceCheck {
  const surface = "/api/v1/facts";
  if (status !== 200) return fail(surface, `expected HTTP 200, got ${status}`);
  if (
    !isPlainObject(body) ||
    !isNonNegativeInteger(body.count) ||
    typeof body.project !== "string" ||
    !Array.isArray(body.facts)
  ) {
    return fail(surface, "response did not match the {count, project, facts} shape");
  }
  return pass(surface, `count=${body.count}`);
}

export function assertTasksSurface(status: number, body: unknown): SurfaceCheck {
  const surface = "/api/v1/tasks";
  if (status !== 200) return fail(surface, `expected HTTP 200, got ${status}`);
  if (
    !isPlainObject(body) ||
    !isNonNegativeInteger(body.count) ||
    typeof body.project !== "string" ||
    typeof body.status_filter !== "string" ||
    !isNonNegativeInteger(body.total_tasks) ||
    !Array.isArray(body.tasks)
  ) {
    return fail(
      surface,
      "response did not match the {count, project, status_filter, total_tasks, tasks} shape",
    );
  }
  return pass(surface, `count=${body.count}`);
}

/**
 * The load-bearing assertion (docs/archive/architecture/azure-hybrid-deployment-plan.md
 * G6 spec). The two counts arrive through independent code paths -- /ready
 * through the storage adapter, this through raw SQL -- so agreement is real
 * cross-verification, not the same number read twice.
 */
export function assertEventCountAgreement(sqlCount: number, readyEventCount: number): SurfaceCheck {
  const surface = "event_count agreement (storage adapter vs direct SQL)";
  if (sqlCount !== readyEventCount) {
    return fail(
      surface,
      `/ready reported ${readyEventCount} via the storage adapter, direct SQL reported ${sqlCount}`,
    );
  }
  return pass(surface, `both paths agree at ${sqlCount}`);
}
