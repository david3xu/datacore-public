# Live smoke tests

This directory holds committed counterparts of the ad-hoc `/tmp/` driver
scripts that drove live verification of every release in the
cost-and-lifecycle arc (0.1.52 → 0.1.59). Per the product-readiness
roadmap item P0-11, these are now part of the codebase so:

- Every release ceremony runs the same smokes the prior release did
- Operators can re-run the smokes after install to verify their setup
- CI can catch regressions in the live data path, not just the unit
  layer

## How to run

```bash
DATACORE_SMOKE_LEAN_BIN=/Users/.../current/lean-azure \
DATACORE_SMOKE_LEAN_USAGE_JSONL=/Users/.../.datacore-local/llm-usage.jsonl \
  bun deploy/local-edition/smoke-tests/all.ts
```

The runner skips any smoke whose required env isn't set (with a clear
message — no silent skip). It exits 0 only when every non-skipped smoke
passes.

## What's here

| File | What it does |
|---|---|
| `all.ts` | Runner. Calls each smoke in sequence, surfaces pass/fail, sets exit code. |
| `t9-handoff-roundtrip.ts` | End-to-end T9 verification. Fires N lean calls under WSID1, observes orchestrator threshold crossing, reads the handoff file, dispatches under WSID2 with the summary embedded, asserts the post-handoff call's tokens are visibly higher than pre-handoff (proving the summary made it into the request). |
| `fault-upstream.ts` | Reusable fault-injection HTTP server for any retry-shaped feature. Returns FAULT_STATUS for the first FAULT_COUNT calls, then synthetic success. T7 used it to verify single-shot 5xx retry. |

## Adding new smokes

Per release that adds a new live-verified feature, add an entry to the
`SMOKES` array in `all.ts` pointing at a new `.ts` file alongside this
README. The smoke should:

1. Read all config from env, fail loudly on missing (SSOT rule — no
   hardcoded defaults).
2. Print a clear header + section markers so the runner's output is
   readable in CI logs.
3. Exit 0 on pass, non-zero on any failure, with a one-line failure
   reason on stderr.
4. Clean up any temp files / processes it spawned in `finally`.
5. Assert an empirical property, not just "the code returned" — e.g.
   "post-handoff tokens > pre-handoff median tokens" rather than
   "lean-azure exited 0".

## Why these are committed, not in `/tmp/`

During the cost-and-lifecycle arc, live verification was done with
driver scripts I wrote into `/tmp/` and didn't commit. They proved the
features worked at release time, but:

- They're not reproducible from a fresh clone of origin/main
- They drifted between releases (each release had its own variant)
- New operators couldn't tell what the live verification bar was
- Regressions in the live path wouldn't surface until manual smoke

Moving them here closes those gaps. Lesson logged at end of arc as
"Live-verify earns its keep" — but it earns more keep when it's
reproducible.
