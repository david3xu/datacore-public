import { describe, expect, test } from "bun:test";
import {
  assertEventCountAgreement,
  assertEventsSurface,
  assertFactsSurface,
  assertReadySurface,
  assertSearchSurface,
  assertTasksSurface,
} from "./assertions";
import { parsePsqlCount } from "./sql-count";

const READY_BODY = { event_count: 42, status: "ok" };
const EVENTS_BODY = { count: 3, events: [{}, {}, {}], project: "datacore-platform" };
const SEARCH_BODY = {
  count: 1,
  project: "datacore-platform",
  query: "task",
  read_model: { kind: "postgres_fts" },
  results: [{}],
  retrieval: "events",
};
const FACTS_BODY = { count: 0, facts: [], project: "datacore-platform" };
const TASKS_BODY = {
  count: 2,
  project: "datacore-platform",
  status_filter: "all",
  tasks: [{}, {}],
  total_tasks: 2,
};

describe("live-database-read-surface assertions", () => {
  test("accepts a well-formed /ready response with real data", () => {
    const result = assertReadySurface(200, READY_BODY);
    expect(result.check.ok).toBe(true);
    expect(result.eventCount).toBe(42);
  });

  test("rejects a non-200 /ready status", () => {
    const result = assertReadySurface(503, READY_BODY);
    expect(result.check.ok).toBe(false);
    expect(result.eventCount).toBeNull();
  });

  test("rejects a zero event_count as not real data", () => {
    const result = assertReadySurface(200, { event_count: 0 });
    expect(result.check.ok).toBe(false);
    expect(result.eventCount).toBe(0);
  });

  test("rejects a /ready body missing event_count", () => {
    const result = assertReadySurface(200, { status: "ok" });
    expect(result.check.ok).toBe(false);
    expect(result.eventCount).toBeNull();
  });

  test("accepts a well-formed /api/v1/events response", () => {
    expect(assertEventsSurface(200, EVENTS_BODY).ok).toBe(true);
  });

  test("rejects an /api/v1/events response missing the events array", () => {
    expect(assertEventsSurface(200, { count: 3, project: "p" }).ok).toBe(false);
  });

  test("accepts a well-formed /api/v1/search response", () => {
    expect(assertSearchSurface(200, SEARCH_BODY).ok).toBe(true);
  });

  test("rejects a search response missing read_model", () => {
    const { read_model: _readModel, ...rest } = SEARCH_BODY;
    expect(assertSearchSurface(200, rest).ok).toBe(false);
  });

  test("accepts a well-formed /api/v1/facts response, even with zero facts", () => {
    expect(assertFactsSurface(200, FACTS_BODY).ok).toBe(true);
  });

  test("accepts a well-formed /api/v1/tasks response", () => {
    expect(assertTasksSurface(200, TASKS_BODY).ok).toBe(true);
  });

  test("rejects a tasks response with a non-array tasks field", () => {
    expect(assertTasksSurface(200, { ...TASKS_BODY, tasks: "nope" }).ok).toBe(false);
  });

  test("agrees when SQL and /ready counts match", () => {
    expect(assertEventCountAgreement(42, 42).ok).toBe(true);
  });

  test("disagrees when SQL and /ready counts diverge, naming both numbers", () => {
    const result = assertEventCountAgreement(41, 42);
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("41");
    expect(result.detail).toContain("42");
  });
});

describe("parsePsqlCount", () => {
  test("parses a plain integer", () => {
    expect(parsePsqlCount("42\n")).toBe(42);
  });

  test("rejects non-numeric psql output", () => {
    expect(() => parsePsqlCount('ERROR: relation "events" does not exist')).toThrow();
  });

  test("rejects a negative number", () => {
    expect(() => parsePsqlCount("-1")).toThrow();
  });
});
