import { describe, expect, test } from "bun:test";
import { parseEnvText, renderEnv, stripSurroundingShellQuotes } from "./parser";

describe("stripSurroundingShellQuotes", () => {
  test("strips one pair of surrounding single quotes", () => {
    expect(stripSurroundingShellQuotes(`'{"a":"/b"}'`)).toBe(`{"a":"/b"}`);
  });
  test("strips one pair of surrounding double quotes", () => {
    expect(stripSurroundingShellQuotes(`"value"`)).toBe("value");
  });
  test("leaves a bare value unchanged (idempotent)", () => {
    expect(stripSurroundingShellQuotes(`{"a":"/b"}`)).toBe(`{"a":"/b"}`);
    expect(stripSurroundingShellQuotes("plain")).toBe("plain");
    expect(stripSurroundingShellQuotes("")).toBe("");
  });
  test("leaves an unbalanced/mismatched quote unchanged", () => {
    expect(stripSurroundingShellQuotes(`'unterminated`)).toBe(`'unterminated`);
    expect(stripSurroundingShellQuotes(`"mismatch'`)).toBe(`"mismatch'`);
  });
});

describe("bundle .env round-trip for shell-quoted JSON (host-worker-bridge regression)", () => {
  const json = `{"datacore-platform":"/Users/me/Developer/datacore-platform","syntion":"/Users/me/Developer/syntion"}`;
  const line = `DATACORE_WORKER_PROJECT_WORKSPACES='${json}'`;

  test("parseEnvText keeps the single-quoted value verbatim and renderEnv round-trips it bash-safe", () => {
    const parsed = parseEnvText(line);
    expect(parsed.values.DATACORE_WORKER_PROJECT_WORKSPACES).toBe(`'${json}'`);
    expect(renderEnv(parsed, [])).toBe(`${line}\n`);
  });

  test("a programmatic reader strips the quotes back to parseable JSON", () => {
    const parsed = parseEnvText(line);
    const logical = stripSurroundingShellQuotes(parsed.values.DATACORE_WORKER_PROJECT_WORKSPACES);
    expect(logical).toBe(json);
    expect(() => JSON.parse(logical)).not.toThrow();
    expect(Object.keys(JSON.parse(logical))).toEqual(["datacore-platform", "syntion"]);
  });
});

test("renderEnv preserves a value listed in neither the file order nor appendOrder", () => {
  // The 2026-08-25 defect. renderEnv walked env.order, then appendOrder, and
  // discarded anything in neither -- silently. inheritOperatorState copies
  // arbitrary operator keys into values and renders through a FIXED appendOrder,
  // so every operator key the bundle template did not already contain was lost on
  // each install. DATACORE_RUN_CLI_WORKER_OBSERVABILITY_TEE_DIR went this way, and
  // with it the only capture of agent stdout.
  //
  // Asserting that specific key would have fixed one name. Asserting that an
  // ARBITRARY unlisted key survives is what stops the next one.
  const parsed = parseEnvText("KNOWN=1\n");
  const withOperatorKey = {
    values: { ...parsed.values, OPERATOR_ADDED_KEY: "kept", ANOTHER_UNLISTED: "also kept" },
    order: parsed.order,
  };

  const rendered = renderEnv(withOperatorKey, ["SOME_OTHER_KEY"]);

  expect(rendered).toContain("KNOWN=1");
  expect(rendered).toContain("OPERATOR_ADDED_KEY=kept");
  expect(rendered).toContain("ANOTHER_UNLISTED=also kept");
  // Round trip: reparsing must recover every key, or the loss has just moved.
  expect(parseEnvText(rendered).values).toEqual(withOperatorKey.values);
});

test("renderEnv does not duplicate a key present in both appendOrder and values", () => {
  // The leftover pass must not re-emit what appendOrder already emitted.
  const rendered = renderEnv({ values: { A: "1" }, order: [] }, ["A"]);
  const aLines = rendered.split("\n").filter((line) => line.startsWith("A="));
  expect(aLines.length).toBe(1);
});
