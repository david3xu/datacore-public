import { describe, expect, test } from "bun:test";

import { main } from "../update-worker-presence";

describe("update-worker-presence main(args) validation", () => {
  test("heartbeat accepts 4 args", () => {
    const code = main(["/tmp/presence.json", "heartbeat", "codex@test", "1234"]);
    expect(code).toBe(0);
  });

  test("heartbeat accepts 5 args with stale timeout", () => {
    const code = main(["/tmp/presence.json", "heartbeat", "codex@test", "1234", "30"]);
    expect(code).toBe(0);
  });

  test("heartbeat rejects empty pid", () => {
    const code = main(["/tmp/presence.json", "heartbeat", "codex@test", ""]);
    expect(code).toBe(2);
  });

  test("heartbeat rejects wrong arity (3)", () => {
    const code = main(["/tmp/presence.json", "heartbeat", "codex@test"]);
    expect(code).toBe(2);
  });

  test("heartbeat rejects wrong arity (6)", () => {
    const code = main(["/tmp/presence.json", "heartbeat", "codex@test", "1234", "30", "extra"]);
    expect(code).toBe(2);
  });

  test("set rejects empty launcher", () => {
    const code = main(["/tmp/presence.json", "set", "codex@test", "", "codex", "gpt-5", "1234"]);
    expect(code).toBe(2);
  });

  test("set rejects empty cli", () => {
    const code = main(["/tmp/presence.json", "set", "codex@test", "bridge", "", "gpt-5", "1234"]);
    expect(code).toBe(2);
  });

  test("set rejects empty model_alias", () => {
    const code = main(["/tmp/presence.json", "set", "codex@test", "bridge", "codex", "", "1234"]);
    expect(code).toBe(2);
  });

  test("set rejects empty pid", () => {
    const code = main(["/tmp/presence.json", "set", "codex@test", "bridge", "codex", "gpt-5", ""]);
    expect(code).toBe(2);
  });
});
