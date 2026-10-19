# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Two-codebase context

- **This repository** (`services/runtime/` within `datacore-platform`) is the clean-slate customer product runtime.
- **Legacy reference** (`/path/to/datacore/`) remains the internal AI-team ops platform.

If a request sounds ambiguous, resolve which codebase it targets before making changes. Treat the legacy repo as a quarry for behavior and tests, never as a structural donor — see `../../docs/decisions/0002-legacy-repo-reuse-policy.md`.

## Read order

1. `AGENTS.md` — repo-specific agent guardrails
2. `README.md`
3. `SETUP.md`
4. `docs/architecture/DIRECTORY.md`
5. `plan.md` — durable build order and slice acceptance rules
6. `docs/decisions/` — every ADR with status `Accepted` is binding within its scope

## Common commands

Runtime is TypeScript on Bun. There is no separate lint step.

| Command | Purpose |
| --- | --- |
| `bun run dev` | run the server with `--hot` reload from `src/index.ts` |
| `bun run start` | run once, no reload |
| `bun run typecheck` | `tsc --noEmit` |
| `bun test` | run the self-contained test lane (`tests/platform`, selected integration, `tests/invariants/static`) |
| `bun run test:db` | run the DB-backed test lane (`tests/e2e`, DB-backed integration, `tests/invariants/runtime`) |
| `bun test <path>` | run a single test file (e.g. `bun test tests/e2e/events.slice1.e2e.test.ts`) |
| `bun run check` | typecheck + `audit drift` + self-contained tests; default local CI surface |
| `bun run check:db` | `bun run check` plus the explicit DB-backed lane; mirrors root `runtime-check` CI |
| `bun run audit drift` | enforces contract / surface-parity / vocab single-source / api-surface.md staleness |
| `bun run generate:contracts` | regenerates `contracts/mcp/*.json` consumers and `docs/architecture/api-surface.md` route tables |
| `bun run release-bar` | runs the six-box release-bar proof against a built image; `DATACORE_RB_IMAGE=datacore:dev` to pin |
| `bun run backup-restore-proof` | executable operator proof for backup/restore |
| `bun run observability-proof` | executable proof for `/health`, `/ready`, `/metrics`, log shape |
| `bun run build:customer-bundle` | produces the source-free distribution under `deploy/customer-bundle/` |
| `bun run build` | compile a single binary to `dist/datacore` |

Postgres-backed e2e tests fail loud when database config is missing — that is intentional. Do not silently skip them.

## Architecture in one screen

The runtime is a single Bun process exposing one port (`43123`) over two transports (HTTP at `/api/v1`, MCP at `/mcp`). Both transports call the same feature services. The v1 shape is three flagship capabilities plus two supporting feature services:

1. **memory** — append-only events, search, audit trail
2. **context** — warm-start context assembly
3. **tasks** — task lifecycle and handoff
4. **facts** — derived fact projection/read surface
5. **questions** — question/answer inbox read-model

### Dependency direction (do not violate)

`transport → app → features → platform / adapters → storage`

Platform never imports feature behavior. Adapters never import features. Transport never reaches past app wiring into adapters directly. See `AGENTS.md` §"Core guardrails".

### Source-of-truth map

The runtime is the single authority for its public surface; ADR 0003 is binding. When changing anything contract-shaped, follow these anchors instead of editing in multiple places:

| Concern | Source of truth |
| --- | --- |
| Event-type vocabulary | `src/platform/events/types.ts` (imported by envelope, MCP transport, tasks) — exactly one declaration of `SUPPORTED_EVENT_TYPES` |
| HTTP route registry | `src/platform/contracts/endpoints.ts` |
| MCP tool surface | `contracts/mcp/*.json` (loaded directly by the runtime; not generated from TS) |
| HTTP OpenAPI | `contracts/http/openapi.yaml` (hand-authored; drift caught by surface-parity test + `audit drift`) |
| Validator | `src/platform/contracts/schema-validation.ts` (Ajv; one engine for both transports) |
| Shared bounds / port / service strings | `src/platform/contracts/bounds.ts`, runtime identity in `src/platform/contracts/runtime-identity.ts` |
| Event semantics | `docs/architecture/event-model.md` + `contracts/event-schemas/` + `../../packages/platform-contracts/contracts/audit-events/` |
| Append-only invariant | Postgres trigger `datacore_prevent_event_mutation` + transactional event-append-with-projection |

Surface drift between transports is gated by `tests/platform/surface-parity.test.ts`. The `SUPPORTED_EVENT_TYPES` identifier is grep-checked to a single export.

### Build discipline (slices)

Work lands as **vertical slices**: one thin cut through transport → feature → platform → adapter → storage that makes one behavior observable end-to-end. Slices 1–7 are complete (HTTP append/read, search, task lifecycle, projections, warm-start, MCP, contract source-of-truth). Current focus is the release-bar (DCR-RB1–6) and release-closure (DCR-RC1–6) bundles defined in `plan.md` — these add no new product surface; they prove the existing one.

Each slice owns only the contracts and runtime files it actually exercises. Later slices extend; earlier slices do not anticipate. A slice is done when its e2e passes against `docker compose up`, `bun run check` is green, `bun run check:db` is green for DB-backed paths, and `CHANGELOG.md` is updated under `[Unreleased]` if repo shape or product contract changed.

## Locked names (do not rename without an ADR)

| Thing | Value |
| --- | --- |
| Product name | Datacore |
| Server binary / container | `datacore` |
| Env var prefix | `DATACORE_` |
| Host config dir | `~/.datacore` |
| Container data dir | `/var/lib/datacore` |
| Docker image | `DATACORE_IMAGE` operator-selected image (local default `datacore:<version>`) |
| Default port | `43123` (one canonical port across docs and examples) |
| MCP endpoint | `/mcp` (Streamable HTTP) |
| HTTP API prefix | `/api/v1` |
| Health / readiness | `/health`, `/ready` |
| v1 storage / search | Postgres + Postgres FTS |

## Change discipline

- Prefer targeted edits over speculative scaffolding. No file-level TODO scaffolds — deferred work goes in tasks, not empty files.
- Keep feature naming simple inside `src/features/`; avoid redundant prefixes.
- Update `CHANGELOG.md` under `[Unreleased]` for any change that materially affects repo shape or product contract.
- Stage explicit file lists; never rely on broad staging commands.
- Do not add new top-level subsystems unless they are part of the v1 product story.
- An accepted ADR is overridden only by a superseding ADR landed in the same change. Do not bypass silently.

## Cross-slice guardrails (durable lessons)

- **Contracts are executable.** Schemas under `contracts/` are enforced through the shared runtime validator used by both HTTP and MCP — never doc-only.
- **One owner per slice.** When a slice also changes shared infrastructure, centralize that change instead of letting parallel builders drift the same public surface.
- **"Done" ≠ green tests.** A slice is closed when review findings are either fixed or converted into explicit follow-up tasks in Datacore.
- **Projections preserve the event-log contract.** Rebuild output must be deterministic; append-time projection shares the same guarantees as replay.
- **One source of truth for shared vocabularies.** Reuse exported event/status lists and validators rather than copying enums into HTTP, MCP, and runtime layers separately.
- **Promotion to `docs/`** requires the rule to have proven durable across at least one full slice close. Speculation stays in `plan.md`; retrospectives in `CHANGELOG.md`; durable decisions become ADRs.
