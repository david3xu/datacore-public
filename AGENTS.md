> Public source snapshot: [ADR 0030](docs/decisions/0030-mit-public-source-snapshot.md) governs licensing. Private operating records are excluded; references to past deployments do not establish readiness of this copy.

# AGENTS.md

## Read First

- Read `README.md` -> `plan.md` -> `docs/documentation-map.md` before making repo-wide changes.
- Treat `plan.md` as the source of truth for cross-service status and sequencing.
- Accepted ADRs in `docs/decisions/` are binding. If a change would violate one, add a superseding ADR in the same change.
- If you work inside `services/runtime/`, read `services/runtime/AGENTS.md` and `services/runtime/CLAUDE.md`; they contain deeper runtime-only rules and commands.

## Repo Shape

- This repo is the supported staging-shell monorepo for one product with three services: `services/runtime`, `services/coordinator`, and `services/gateway`.
- Supported build, proof, CI, and release flows terminate in this repo. Do not depend on sibling checkouts or split repos.
- Root `tests/` contains repo-level test code only. Executable proof harnesses live under `proofs/`; they are verification code, not product runtime implementation or reusable operator logic.
- `services/shared/` is for cross-service JSON-contract material, not shared implementation code.
- Shared code and contracts belong in `packages/`, especially `runtime-client`, `runtime-contracts`, `lifecycle-vocabulary`, `platform-contracts`, and `platform-test-support`.
- Binding dependency direction is `transport -> app -> features -> platform/adapters -> storage`.
- Runtime is the system of record. Coordinator and Gateway are Runtime clients and do not call each other directly.

## Support Status

- Do not equate runnable compose/proof surfaces with promoted support rows.
- `services/coordinator/compatibility/runtime-coordinator.json` is the only supported multi-service tuple today.
- `services/gateway/compatibility/runtime-gateway.json` is **`supported`** at externally tagged Runtime **`v0.1.14`** (the `0.1.10`–`0.1.14` window was externally tagged 2026-05-31). In-tree Runtime release head is **`0.1.65`** (2026-06-13, Wave-1 lifecycle correctness); compatibility rows are not auto-promoted to that head.
- `compatibility/full-platform.json` is still `unsupported` until the remaining Runtime release and Coordinator soak gates close.

## Worker evidence defaults (Wave-1, **0.1.65**)

Binding for all implementation workers:

- New `phase=implementation` tasks inherit `IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE` at `startTask` when `required_evidence` is omitted (`2224b6f`, decision `019ebc38-0e68`; six keys). Explicit `required_evidence: []` is the only opt-out.
- Before marking a task complete or expecting review auto-dispatch, workers must write evidence Runtime can verify — notably a task-linked `code_node` event when `code_graph_updated` is in `required_evidence`. Chat output alone does not satisfy the gate.
- `lesson_ref` is a recognized evidence key (`8abc30d`, decision `019eb6ed-9525`) gate-enforced at **close** via the `missing_lesson_capture` blocker; it is intentionally not in the implementation-create default (lessons are captured at close, after review).

## Toolchain And Entry Points

- Bun workspace only: `packageManager` is `bun@1.3.13`, with workspaces at `services/*` and `packages/*`.
- Run `bun run install:workspace` from the repo root before other checks, and again after lockfile changes. This is the supported install path and cleans stale nested `node_modules`.
- Root operator/proof entrypoints live in `scripts/` and `docker-compose.yml`; reusable logic is intentionally pushed into workspace packages under `packages/operator-diagnostics` and related packages.
- `docker-compose.yml` is the product root entrypoint: Runtime is always present; Coordinator and Gateway are behind compose profiles `coordinator` and `gateway`.
- Front-door client wiring is repo-owned. Use the scripts in `scripts/basic-local-entry/`, `scripts/claude-desktop-config/`, and `scripts/connect-claude-code.sh` instead of editing Claude client configs by hand.

## Commands Agents Usually Guess Wrong

- Root install: `bun run install:workspace`
- Root package tests: `bun run test:packages`
- Root docs guard: `./scripts/check-docs.sh`
- Root product-health quick lane: `./scripts/product-health.sh --quick`
- Root full proof: `./scripts/full-platform-proof.sh`
- Runtime check: `cd services/runtime && bun run check`
- Runtime DB-backed lane: `cd services/runtime && bun run check:db` with `DATACORE_TEST_DATABASE_URL` set; do not silently skip DB coverage when touching DB-backed Runtime paths.
- Coordinator check: `cd services/coordinator && bun run check`
- Gateway check: `cd services/gateway && bun run check`
- Single test pattern across services and packages: `bun test <path-to-test-file>`

## Verification Expectations

- Runtime `bun run check` is stronger than a plain typecheck: it runs `tsc --noEmit`, `audit drift`, and the self-contained test lane.
- CI proves workspace packages before Runtime DB tests; mirror that locally for cross-cutting changes with `bun run test:packages` plus the affected service lane.
- For broad product, packaging, docs, or topology changes, use `./scripts/product-health.sh --quick` as the normal repo-level gate.
- If you change authority docs or doc topology, run `./scripts/check-docs.sh`.

## Docs And Authority Rules

- `docs/documentation-map.md` is the authority index; use it instead of guessing which doc owns a topic.
- If a doc disagrees with `plan.md`, accepted ADRs, or the documentation map, treat the doc as stale and update or demote it.
- Adding a new active top-level doc under `docs/product/` or `docs/operations/` should come with updates to `docs/documentation-map.md` and `scripts/check-docs.sh` in the same change.

## Repo-Specific Constraints

- Maintained product logic is TypeScript-on-Bun. Bash is for thin process boundaries and operator wrappers; do not add new Python product logic without a superseding ADR.
- Do not reintroduce service code under `services/shared/src`.
- Generated env files, bearer tokens, provider keys, proof outputs, Local Edition bundles, and other generated artifacts are local state; do not commit them.
- When changing service packaging or Docker-related startup, prove the image/module path the service actually runs, not just that a build command completes.

## Memory Access (When You Need Context)

When you need context beyond what's in the immediate task description, prefer the cheapest tool that answers the question. Tools, cheapest first:

1. `datacore:search` with `retrieval: "memory"` — single FTS query, ~10% of briefing cost
2. `datacore:warm_start` — project-scoped preamble for mid-task reorientation
3. `datacore:front_door_briefing` — full operator-side context; only call when search and warm_start are insufficient

Do not re-fetch `front_door_briefing` between every step. Use targeted search for WHY/HISTORY; rely on the pre-loaded briefing for what to do NEXT.

### Common recipes (pull from `front_door_briefing.role_guidance.memory_access_patterns` for the canonical list)

- Find prior decisions on a topic: `datacore:search(query="<topic>", retrieval="memory", type="decision")`
- Find prior lessons on a problem: `datacore:search(query="<problem>", retrieval="memory", type="lesson")`
- Find what another worker concluded: `datacore:search(query="<topic>", retrieval="memory", source="<other_worker_agent_id>")`
- Find compressed session_briefings on long-history projects: `datacore:search(query="<topic>", retrieval="memory", memory_kind="session_briefing")`
- Has this been tried before in this project: `datacore:search(query="<approach>", retrieval="memory")`

### Handoff scratchpad (typed notes between workers on the same task)

At task pickup, BEFORE doing research, check for handoff notes the previous worker may have left:

```text
datacore:search(query="handoff", retrieval="memory", type="note", task_id="<current_task>")
```

When you reject an approach, find a constraint, or finish a sub-task with context the next worker needs, write a handoff note:

```text
datacore:log_event(
  type="note",
  source="<your_agent_id>",
  content="Rejected approach X because Y; consider Z next.",
  context={ task_id: "<task>", directed_to: "review", tag: "handoff" }
)
```

`directed_to` conventions: `"review"`, `"rework"`, `"implementation"`, or a specific `<agent_id>`. Omit for general task context.

Notes are for inflection points (rejected approach, found constraint, finished sub-task), NOT running commentary or every step.

Full details: [docs/product/phase-5-lazy-memory-guide.md](docs/product/phase-5-lazy-memory-guide.md), [docs/product/phase-8-handoff-scratchpad.md](docs/product/phase-8-handoff-scratchpad.md).
