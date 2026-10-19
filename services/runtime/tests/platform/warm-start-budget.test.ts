// An omitted budget must mean "no cap", not "1200 tokens".
//
// The old default deleted whole layers rather than trimming them, so a project
// with an ordinary amount of history returned `event_count: 0` -- indistinguishable
// from an empty project. warm_start is what an agent calls to orient at session
// start, so it began blind while the call reported success. `limit` already bounds
// the brief; the budget was a second cap on an already-bounded result.

import { describe, expect, test } from "bun:test";

import { WARM_START_LIMIT_DEFAULT } from "../../src/platform/contracts/bounds.js";

describe("warm-start budget defaults", () => {
  test("no default budget constant is exported any more", async () => {
    const bounds = await import("../../src/platform/contracts/bounds.js");
    expect("WARM_START_BUDGET_TOKENS_DEFAULT" in bounds).toBe(false);
  });

  test("the brief is still bounded, by limit rather than by tokens", () => {
    // Removing the token cap does not make the response unbounded: `limit` caps
    // how many events each layer contributes, and it is unchanged.
    expect(WARM_START_LIMIT_DEFAULT).toBe(5);
  });
});
