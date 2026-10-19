import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { prettyJson } from "@datacore/workspace-tooling/json";
import { readJsonObject, readJsonObjectOrThrow, stableJson } from "../src/json.ts";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "operator-diagnostics-json-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

describe("JSON formatters", () => {
  test("shares two-space formatting and keeps file output's final newline explicit", () => {
    const value = { tasks: [], verdict: "ready" };
    expect(prettyJson(value)).toBe(JSON.stringify(value, null, 2));
    expect(prettyJson(value).endsWith("\n")).toBe(false);
    expect(stableJson(value)).toBe(prettyJson(value) + "\n");
  });
});

describe("readJsonObject", () => {
  test("reads objects and returns undefined for absent or unusable files", () => {
    const dir = tempDir();
    const valid = join(dir, "valid.json");
    const malformed = join(dir, "malformed.json");
    const nonObject = join(dir, "non-object.json");
    writeFileSync(valid, JSON.stringify({ version: "0.1.0" }), "utf8");
    writeFileSync(malformed, "{", "utf8");
    writeFileSync(nonObject, "[]", "utf8");

    expect(readJsonObject(valid)).toEqual({ version: "0.1.0" });
    expect(readJsonObject(join(dir, "missing.json"))).toBeUndefined();
    expect(readJsonObject(malformed)).toBeUndefined();
    expect(readJsonObject(nonObject)).toBeUndefined();
  });
});

describe("readJsonObjectOrThrow", () => {
  test("reads an object and keeps strict errors for unusable files", () => {
    const dir = tempDir();
    const valid = join(dir, "valid.json");
    const malformed = join(dir, "malformed.json");
    const nonObject = join(dir, "non-object.json");
    writeFileSync(valid, JSON.stringify({ version: "0.1.0" }), "utf8");
    writeFileSync(malformed, "{", "utf8");
    writeFileSync(nonObject, "[]", "utf8");

    expect(readJsonObjectOrThrow(valid)).toEqual({ version: "0.1.0" });
    expect(() => readJsonObjectOrThrow(nonObject, "expected object")).toThrow("expected object");
    expect(() => readJsonObjectOrThrow(malformed)).toThrow(SyntaxError);
    expect(() => readJsonObjectOrThrow(join(dir, "missing.json"))).toThrow(/ENOENT/);
  });
});
