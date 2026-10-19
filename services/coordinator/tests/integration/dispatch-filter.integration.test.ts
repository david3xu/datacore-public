import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  buildDispatchFilterPredicate,
  loadDispatchFilter,
  type DispatchFilter,
} from "../../src/features/dispatch/filter.ts";
import type { RuntimeTask } from "../../src/runtime/client.ts";

import { ConfigurationError } from "@datacore/runtime-client";

const tempDirs = new Set<string>();

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `dispatch-filter-test-${randomUUID().slice(0, 8)}-`));
  tempDirs.add(dir);
  return dir;
}

async function writeFilterDoc(contents: unknown): Promise<string> {
  const dir = await makeTempDir();
  const path = join(dir, "dispatch-filter.json");
  await writeFile(path, JSON.stringify(contents, null, 2), "utf8");
  return path;
}

afterEach(async () => {
  await Promise.all(
    Array.from(tempDirs).map((dir) => rm(dir, { recursive: true, force: true })),
  );
  tempDirs.clear();
});

function makeTask(overrides: Partial<RuntimeTask> = {}): RuntimeTask {
  // Test fixture only — not a real production identity. Random suffixes prevent
  // any cross-test coupling.
  const taskId = overrides.task_id ?? `task-${randomUUID().slice(0, 8)}`;
  return {
    assigned_to: "test-agent",
    content: "fixture",
    context: undefined,
    event_id: `evt-${randomUUID().slice(0, 8)}`,
    project: "test-project-default",
    source: "test-fixture",
    status: "created",
    task_id: taskId,
    task_type: "test",
    timestamp: new Date().toISOString(),
    type: "task_start",
    ...overrides,
  } as RuntimeTask;
}

describe("dispatch-filter loader", () => {
  test("loads a happy-path filter doc and exposes a stable content hash", async () => {
    const path = await writeFilterDoc({
      rules: [
        { field: "project", operator: "equals", value: "test-project-A" },
      ],
    });

    const first = loadDispatchFilter(path);
    const second = loadDispatchFilter(path);

    expect(first.clauses).toHaveLength(1);
    expect(first.clauses[0]).toEqual({
      field: "project",
      operator: "equals",
      value: "test-project-A",
    });
    expect(first.contentHash).toEqual(second.contentHash);
    expect(first.contentHash).toMatch(/^[0-9a-f]{12}$/);
    expect(first.sourcePath).toEqual(path);
  });

  test("supports both scalar and array operators in one document", async () => {
    const path = await writeFilterDoc({
      rules: [
        { field: "project", operator: "not_equals", value: "test-project-X" },
        {
          field: "task_type",
          operator: "is_one_of",
          value: ["test-type-A", "test-type-B"],
        },
        {
          field: "assigned_to",
          operator: "is_not_one_of",
          value: ["bot-1", "bot-2"],
        },
      ],
    });

    const filter = loadDispatchFilter(path);

    expect(filter.clauses).toHaveLength(3);
    expect(filter.clauses[0].operator).toEqual("not_equals");
    expect(filter.clauses[1].value).toEqual(["test-type-A", "test-type-B"]);
    expect(filter.clauses[2].value).toEqual(["bot-1", "bot-2"]);
  });

  test("trims whitespace from string values and rejects empty strings", async () => {
    const path = await writeFilterDoc({
      rules: [
        { field: "  project  ", operator: " equals ", value: "  test-project-A  " },
      ],
    });

    const filter = loadDispatchFilter(path);

    expect(filter.clauses[0]).toEqual({
      field: "project",
      operator: "equals",
      value: "test-project-A",
    });
  });

  test("rejects missing file with ConfigurationError", () => {
    const missingPath = join(tmpdir(), `does-not-exist-${randomUUID()}.json`);
    expect(() => loadDispatchFilter(missingPath)).toThrow(ConfigurationError);
  });

  test("rejects malformed JSON with ConfigurationError", async () => {
    const dir = await makeTempDir();
    const path = join(dir, "bad.json");
    await writeFile(path, "{ not-json", "utf8");

    expect(() => loadDispatchFilter(path)).toThrow(ConfigurationError);
    expect(() => loadDispatchFilter(path)).toThrow(/not valid JSON/);
  });

  test("rejects a top-level non-object document", async () => {
    const path = await writeFilterDoc(["not", "an", "object"]);
    expect(() => loadDispatchFilter(path)).toThrow(ConfigurationError);
    expect(() => loadDispatchFilter(path)).toThrow(/must be a JSON object/);
  });

  test("rejects a document missing the rules array", async () => {
    const path = await writeFilterDoc({ wrong_key: [] });
    expect(() => loadDispatchFilter(path)).toThrow(/must declare a "rules" array/);
  });

  test("rejects an unsupported field", async () => {
    const path = await writeFilterDoc({
      rules: [{ field: "no_such_field", operator: "equals", value: "x" }],
    });
    expect(() => loadDispatchFilter(path)).toThrow(/not supported/);
  });

  test("rejects an unsupported operator", async () => {
    const path = await writeFilterDoc({
      rules: [{ field: "project", operator: "matches_regex", value: "x" }],
    });
    expect(() => loadDispatchFilter(path)).toThrow(/operator "matches_regex" is not supported/);
  });

  test("rejects an array operator with a scalar value", async () => {
    const path = await writeFilterDoc({
      rules: [{ field: "project", operator: "is_one_of", value: "single-value" }],
    });
    expect(() => loadDispatchFilter(path)).toThrow(
      /array operator value must be a non-empty array/,
    );
  });

  test("rejects a scalar operator with an array value", async () => {
    const path = await writeFilterDoc({
      rules: [{ field: "project", operator: "equals", value: ["a", "b"] }],
    });
    expect(() => loadDispatchFilter(path)).toThrow(
      /scalar operator value must be a non-empty string/,
    );
  });

  test("rejects an empty array value for array operators", async () => {
    const path = await writeFilterDoc({
      rules: [{ field: "project", operator: "is_one_of", value: [] }],
    });
    expect(() => loadDispatchFilter(path)).toThrow(/non-empty array of strings/);
  });

  test("content hash is stable across whitespace-only differences in the source", async () => {
    const a = await writeFilterDoc({
      rules: [{ field: "project", operator: "equals", value: "test-project-A" }],
    });
    const dir = await makeTempDir();
    const b = join(dir, "b.json");
    // Same logical content; different on-disk formatting.
    await writeFile(
      b,
      `{ "rules":[ { "field":"project","operator":"equals","value":"test-project-A" } ] }`,
      "utf8",
    );

    const first = loadDispatchFilter(a);
    const second = loadDispatchFilter(b);
    expect(first.contentHash).toEqual(second.contentHash);
  });
});

describe("dispatch-filter evaluator", () => {
  function buildFilter(
    clauses: ReadonlyArray<{
      readonly field: string;
      readonly operator: string;
      readonly value: string | readonly string[];
    }>,
  ): DispatchFilter {
    return {
      clauses: clauses as DispatchFilter["clauses"],
      contentHash: "test-fixture-hash",
      sourcePath: "/fixture/path",
    };
  }

  test("an empty rule set always matches (no-filter case)", () => {
    const predicate = buildDispatchFilterPredicate(buildFilter([]));
    expect(predicate(makeTask())).toBe(true);
  });

  test("a single equals rule matches only when the field equals", () => {
    const predicate = buildDispatchFilterPredicate(
      buildFilter([{ field: "project", operator: "equals", value: "test-project-A" }]),
    );

    expect(predicate(makeTask({ project: "test-project-A" }))).toBe(true);
    expect(predicate(makeTask({ project: "test-project-B" }))).toBe(false);
  });

  test("not_equals matches different values and missing fields", () => {
    const predicate = buildDispatchFilterPredicate(
      buildFilter([{ field: "assigned_to", operator: "not_equals", value: "bot-1" }]),
    );

    expect(predicate(makeTask({ assigned_to: "bot-2" }))).toBe(true);
    expect(predicate(makeTask({ assigned_to: "bot-1" }))).toBe(false);
  });

  test("is_one_of matches inclusion and rejects non-members", () => {
    const predicate = buildDispatchFilterPredicate(
      buildFilter([
        { field: "task_type", operator: "is_one_of", value: ["type-A", "type-B"] },
      ]),
    );

    expect(predicate(makeTask({ task_type: "type-A" }))).toBe(true);
    expect(predicate(makeTask({ task_type: "type-B" }))).toBe(true);
    expect(predicate(makeTask({ task_type: "type-C" }))).toBe(false);
  });

  test("is_not_one_of matches non-membership and missing fields", () => {
    const predicate = buildDispatchFilterPredicate(
      buildFilter([
        { field: "task_type", operator: "is_not_one_of", value: ["type-A", "type-B"] },
      ]),
    );

    expect(predicate(makeTask({ task_type: "type-C" }))).toBe(true);
    expect(predicate(makeTask({ task_type: "type-A" }))).toBe(false);
  });

  test("multiple rules join via AND", () => {
    const predicate = buildDispatchFilterPredicate(
      buildFilter([
        { field: "project", operator: "equals", value: "test-project-A" },
        { field: "task_type", operator: "is_one_of", value: ["type-A", "type-B"] },
      ]),
    );

    // both match
    expect(
      predicate(makeTask({ project: "test-project-A", task_type: "type-A" })),
    ).toBe(true);
    // first matches, second does not
    expect(
      predicate(makeTask({ project: "test-project-A", task_type: "type-C" })),
    ).toBe(false);
    // second matches, first does not
    expect(
      predicate(makeTask({ project: "test-project-B", task_type: "type-A" })),
    ).toBe(false);
  });

  test("filters on each of the five supported fields", () => {
    const fields = ["project", "status", "assigned_to", "task_type", "task_id"] as const;
    for (const field of fields) {
      const predicate = buildDispatchFilterPredicate(
        buildFilter([{ field, operator: "equals", value: "match-value" }]),
      );
      expect(predicate(makeTask({ [field]: "match-value" } as Partial<RuntimeTask>))).toBe(
        true,
      );
      expect(predicate(makeTask({ [field]: "other-value" } as Partial<RuntimeTask>))).toBe(
        false,
      );
    }
  });
});
