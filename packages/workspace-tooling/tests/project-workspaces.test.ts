import { describe, expect, test } from "bun:test";

import { hasProjectWorkspaceMapping, parseProjectWorkspaces } from "../project-workspaces.ts";

describe("@datacore/workspace-tooling project workspaces", () => {
  test("parseProjectWorkspaces returns empty map for unset env", () => {
    expect(parseProjectWorkspaces(undefined)).toEqual({});
    expect(parseProjectWorkspaces("   ")).toEqual({});
  });

  test("parseProjectWorkspaces expands tilde paths", () => {
    expect(
      parseProjectWorkspaces('{"syntion":"~/Developer/syntion"}'),
    ).toEqual({
      syntion: `${process.env.HOME}/Developer/syntion`,
    });
  });

  test("hasProjectWorkspaceMapping requires a non-empty mapped path", () => {
    expect(hasProjectWorkspaceMapping("syntion", { syntion: "/repo" })).toBe(true);
    expect(hasProjectWorkspaceMapping("syntion", {})).toBe(false);
    expect(hasProjectWorkspaceMapping("syntion", { syntion: "  " })).toBe(false);
  });
});
