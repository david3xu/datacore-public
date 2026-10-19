import { describe, expect, test } from "bun:test";

import { projectGateIncludes } from "../../src/platform/config/project-gates.ts";

describe("project gate lists", () => {
  test("a named project is covered only when listed", () => {
    expect(projectGateIncludes(["alpha"], "alpha")).toBe(true);
    expect(projectGateIncludes(["alpha"], "beta")).toBe(false);
  });

  test("\"*\" covers every project, alone or alongside names", () => {
    expect(projectGateIncludes(["*"], "azure-smoke")).toBe(true);
    expect(projectGateIncludes(["alpha", "*"], "beta")).toBe(true);
  });

  test("an empty list covers nothing", () => {
    expect(projectGateIncludes([], "alpha")).toBe(false);
  });

  test("accepts a Set, the shape the task guards hold", () => {
    expect(projectGateIncludes(new Set(["*"]), "azure-smoke")).toBe(true);
    expect(projectGateIncludes(new Set(["alpha"]), "azure-smoke")).toBe(false);
  });

  test("\"*\" is a whole-entry wildcard, not a glob", () => {
    expect(projectGateIncludes(["azure-*"], "azure-smoke")).toBe(false);
  });
});
