# Datacore Platform — Copilot Instructions

See [AGENTS.md](../AGENTS.md) for full guardrails. This file keeps the repo-specific details future Copilot sessions need most often, and mirrors the important guidance from [CLAUDE.md](../CLAUDE.md).

## Build, test, and lint commands

Run from repo root unless noted. This is a Bun workspace (`packageManager`: `bun@1.3.13`) with workspaces at `clients/*`, `services/*`, and `packages/*`.

```bash
bun run install:workspace
./scripts/check-docs.sh
./scripts/product-health.sh --quick
./scripts/product-health.sh --quick --ci
./scripts/full-platform-proof.sh
bun run test:packages
bun run proof:memory
```

Use `bun run install:workspace:update` only when intentionally changing the root `bun.lock`.
Use `product-health --ci` when warning gates should fail a job.

Per-service lanes:

```bash
cd services/runtime && bun run check
cd services/runtime && bun run check:db              # requires DATACORE_TEST_DATABASE_URL
cd services/runtime && bun run build
cd services/runtime && bun run test                 # self-contained lane
cd services/runtime && bun run test:db              # DB-backed lane; requires DATACORE_TEST_DATABASE_URL
cd services/runtime && bun run test:e2e:slice1
cd services/runtime && bun test tests/e2e/events.slice1.e2e.test.ts

cd services/coordinator && bun run check
cd services/coordinator && bun run test
cd services/coordinator && bun run dev
cd services/coordinator && bun test tests/unit/<file>.test.ts
cd services/coordinator && bun test tests/integration/claimer.integration.test.ts
cd services/coordinator && bun run quickstart-proof
cd services/coordinator && bun run runtime-compatibility-proof

cd services/gateway && bun run check
cd services/gateway && bun run test
cd services/gateway && bun run test:runtime
cd services/gateway && bun run dev
cd services/gateway && bun test tests/unit/policy.test.ts
cd services/gateway && bun test tests/runtime/gateway.app.test.ts
cd services/gateway && bun run quickstart-proof
cd services/gateway && bun run runtime-compatibility-proof

cd clients/vscode-extension && bun run check
cd clients/vscode-extension && bun run compile

cd packages/<package-name> && bun test
cd packages/runtime-client && bun test tests/client.test.ts
cd packages/operator-diagnostics && bun test tests/<file>.test.ts
```

Single-test pattern for Bun test suites: from the owning workspace, run `bun test <path-to-test-file>`.

Runtime development commands (run from `services/runtime/`):

```bash
bun run dev                    # hot-reload dev server (src/index.ts, port 43123)
bun run start                  # run once, no reload
bun run typecheck              # tsc --noEmit
bun run audit drift            # standalone contract/surface-parity/vocab drift check
bun run generate:contracts     # regenerate derived API-surface/OpenAPI artifacts from authoritative contracts
bun run release-bar            # six-box release-bar proof (set DATACORE_RB_IMAGE=datacore:dev to pin)
bun run build:customer-bundle  # source-free distribution under deploy/customer-bundle/
bun run observability-proof    # /health, /ready, /metrics, log-shape proof
bun run backup-restore-proof   # backup/restore operator proof
```

Root `tests/` is for repo-level test code only. Executable product proof harnesses live under `proofs/`; reusable operator logic belongs in TypeScript packages such as `packages/operator-diagnostics`, not in proof scripts.

Linting and static gates:

- There is no standalone lint script.
- The standard static gate is `tsc --noEmit`, wrapped by each service's `bun run check`.
- The active VS Code client's `bun run check` typechecks it; `bun run compile` builds its extension bundle.
- Workspace package scripts vary; use `bun run test:packages` for the root package lane and the owning package's manifest for a narrow lane.
- Runtime's `bun run check` also runs `bun run audit drift`, which guards contract and surface drift.
- Product-root readiness is `bash scripts/product-health.sh --quick`; use `--artifact`, `--local-edition`, `--release`, or `--all` only when the change touches those surfaces.

## Front-door / MCP setup

This repo owns the local Claude Desktop / Claude Code wiring. Use the repo scripts instead of editing client configs by hand.

```bash
bash scripts/basic-local-entry/setup.sh
bash scripts/claude-desktop-config/write.sh --apply
bash scripts/connect-claude-code.sh
bash scripts/claude-desktop-config/verify.sh
bash scripts/prove-basic-local-entry.sh
bash scripts/front-door-proof.sh
```

The active VS Code product client is `clients/vscode-extension/`; its [README](../clients/vscode-extension/README.md) owns the current milestone and local F5 workflow. `.codex/config.toml` registers a machine-local Datacore MCP bridge with the `implementation_worker` tool bundle; treat its absolute command path as local configuration rather than a portable product setting.

Authoritative docs:

- [docs/operations/install-to-usage-guide.md](../docs/operations/install-to-usage-guide.md)
- [docs/operations/front-door-claude-desktop-handbook.md](../docs/operations/front-door-claude-desktop-handbook.md)

## High-level architecture

Datacore is **one product** implemented as a staging-shell monorepo with three internal services plus shared workspace packages. The supported build, proof, and release flows terminate in this repo, and `datacore-platform` is now the live MCP-facing system — the legacy AI-team office at `~/Developer/datacore` is retired.

The product-level flow is:

`Human -> front door (Claude Desktop / Claude Code / VS Code client) -> Runtime -> Coordinator -> Worker -> Gateway -> upstream model provider`

Core responsibilities:

| Surface | Responsibility |
| --- | --- |
| Front door tools | Human-facing entrypoints that talk to Runtime first |
| `clients/vscode-extension` | Active chat-first VS Code front door; uses published Runtime contracts and renders Runtime truth |
| `services/runtime` | System of record for memory, tasks, audit, search, and lifecycle truth; exposes MCP and HTTP |
| `services/coordinator` | Polls Runtime for runnable work, claims leases, dispatches workers, and writes coordination evidence back to Runtime |
| `services/gateway` | Governs model egress: resolve caller identity, enforce allowlist policy, call providers, and write governance/usage events back to Runtime |
| `packages/*` | Shared contracts, Runtime client surfaces, lifecycle vocabulary, platform contracts, operator diagnostics, memory tooling, script guards, and test support |
| Root `scripts/`, `docker-compose.yml`, `deploy/`, compatibility manifests, and `.github/workflows/` | Supported operator entrypoints, proofs, packaging, and compatibility evidence |

Fast code-navigation anchors from [docs/architecture/code-map.md](../docs/architecture/code-map.md):

| Surface | Start here |
| --- | --- |
| Runtime process/composition | `services/runtime/src/index.ts`, `services/runtime/src/app/server.ts`, `services/runtime/src/app/runtime.ts` |
| Runtime route authority | `services/runtime/src/platform/contracts/endpoints.ts`, `packages/runtime-contracts/runtime-http-paths.ts`, `packages/runtime-contracts/runtime-mcp.ts` |
| Coordinator composition | `services/coordinator/src/index.ts`, `services/coordinator/src/app/runtime.ts` |
| Gateway composition | `services/gateway/src/index.ts`, `services/gateway/src/gateway/runtime.ts` |
| VS Code client | `clients/vscode-extension/src/extension.ts`, `clients/vscode-extension/src/chat/`, `clients/vscode-extension/src/runtime/` |
| Shared Runtime client/contracts | `packages/runtime-client/index.ts`, `packages/runtime-contracts/`, `packages/platform-contracts/` |

Runtime itself is one Bun process (port `43123`) exposing HTTP at `/api/v1` and MCP at `/mcp`; both transports route through the same app/feature services. The v1 feature surface is:

1. **memory** — append-only events, search, audit trail
2. **context** — warm-start context assembly
3. **tasks** — task lifecycle, claims/leases, and handoff
4. **facts** — derived fact projection / read surface
5. **questions** — question/answer inbox read-model

Ownership shorthand from [docs/architecture/service-and-request-flow-cheat-sheet.md](../docs/architecture/service-and-request-flow-cheat-sheet.md):

- Runtime owns truth.
- Coordinator moves work.
- Gateway governs model egress.
- `packages/*` holds shared cross-service code.

Locked boundaries from [docs/architecture/component-interaction-model.md](../docs/architecture/component-interaction-model.md):

- Runtime is the only system of record.
- Coordinator and Gateway are Runtime clients, not peer control planes.
- Coordinator and Gateway do **not** call each other directly.
- Worker outcomes and Gateway governance evidence flow back into Runtime.
- Front-door tools talk to Runtime first; Coordinator wakes workers from Runtime truth rather than owning workflow state itself.
- Root `docker-compose.yml`, `deploy/`, compatibility manifests, workflows, and root scripts are the product-plane proof/packaging surface; no single service proves product readiness alone.
- Support claims come from `plan.md` and compatibility manifests. Runnable compose/proof surfaces and newer in-tree versions do not promote a support row by themselves.

## Worker evidence defaults (Wave-1, **0.1.65**)

- Omitted `required_evidence` on new implementation tasks materializes `IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE` at create (`2224b6f`). Explicit `[]` opts out.
- Workers must satisfy declared evidence (e.g. task-linked `code_node` for `code_graph_updated`) before complete/review advance; otherwise `lifecycle_readiness` blocks and opt-in review auto-dispatch cannot fire (`eaaec64`). Lesson capture (`lesson_ref`) is gate-enforced at close.

## Runtime source-of-truth anchors

When changing anything contract-shaped inside `services/runtime/`, edit the named anchor instead of duplicating state:

| Concern | Source of truth |
| --- | --- |
| Event-type vocabulary | `src/platform/events/types.ts` — single export of `SUPPORTED_EVENT_TYPES` |
| HTTP route registry | `src/platform/contracts/endpoints.ts` |
| MCP tool surface | `contracts/mcp/*.json` (loaded directly; not generated from TS) |
| HTTP OpenAPI | `contracts/http/openapi.yaml` (hand-authored; drift caught by surface-parity test) |
| Validator | `src/platform/contracts/schema-validation.ts` (Ajv; one engine for both transports) |
| Shared bounds / port / service strings | `src/platform/contracts/bounds.ts`, `src/platform/contracts/runtime-identity.ts` |
| Platform audit event schemas | `packages/platform-contracts/contracts/audit-events/` |
| Append-only invariant | Postgres trigger `datacore_prevent_event_mutation` |

## Locked Runtime names (do not rename without an ADR)

| Thing | Value |
| --- | --- |
| Product name | `Datacore` |
| Server binary / container | `datacore` |
| Env var prefix | `DATACORE_` |
| Host config dir | `~/.datacore` |
| Container data dir | `/var/lib/datacore` |
| Default port | `43123` |
| MCP endpoint | `/mcp` (Streamable HTTP) |
| HTTP API prefix | `/api/v1` |
| Health / readiness endpoints | `/health`, `/ready` |
| v1 storage / search | Postgres + Postgres FTS |

## Key conventions

- **Read order for repo-wide work:** [README.md](../README.md) -> [AGENTS.md](../AGENTS.md) -> [plan.md](../plan.md) -> [docs/documentation-map.md](../docs/documentation-map.md). Use service-local `AGENTS.md` / `CLAUDE.md` files for component-local work, especially under `services/runtime/`.
- **Docs have a clear authority stack:** `plan.md` owns cross-component sequencing/status, accepted ADRs in [docs/decisions/](../docs/decisions/) are binding, and `docs/documentation-map.md` is the index for what file owns what topic.
- **If docs disagree:** treat `plan.md`, accepted ADRs, and the documentation map as authoritative; update or demote stale docs in the same change instead of adding another competing surface.
- **Treat this as a staging-shell monorepo:** distinguish current truth from target-state docs, and do not assume the imported service READMEs override root authority docs.
- **Cross-component contracts are plan-owned:** if a change touches a contract listed in `plan.md`'s cross-component contract table, update `plan.md` in the same change.
- **Choose the owner by responsibility:** canonical state, lifecycle rules, public contracts, and identity/auth truth belong in Runtime; polling, claims, dispatch, retries, and executor profiles belong in Coordinator; provider adapters, allow/deny policy, and model-usage audit metadata belong in Gateway; shared schemas, clients, vocabulary, diagnostics, and reusable boundary-safe helpers belong in `packages/*`.
- **Dependency direction is strict:** `transport -> app -> features -> platform/adapters -> storage`.
- **Language policy is binding:** maintained product logic is TypeScript-on-Bun; Bash is only for thin process boundaries; do not add new Python product logic without a superseding ADR.
- **Shared code belongs in packages:** do not add source under `services/shared/src`; shared contracts and client surfaces belong in `packages/`.
- **`services/shared/` is not a general shared-code area:** treat it as cross-service JSON-contract territory, not a home for reusable implementation logic.
- **The active VS Code product lives under `clients/`:** extend `clients/vscode-extension`, not the superseded `packages/vscode-extension` prototype.
- **VS Code is a Runtime front door, not a control plane:** use published Runtime contracts; do not import `services/runtime/src`, call Coordinator/Gateway/workers directly, add shell execution, or invent hidden polling.
- **Package boundaries are API commitments:** use `workspace:*` for internal dependencies, keep Runtime-only business rules in Runtime, and avoid promoting helpers to `packages/` until reuse or contract stability justifies it.
- **Monorepo-local execution is the supported path:** do not depend on sibling checkouts, split repos, or service-local lockfiles for normal build/proof/CI work.
- **DB-backed Runtime lanes fail loud:** if a change touches Runtime DB paths, run `bun run check:db` and do not silently skip it.
- **Runtime surface changes have named anchors:** event types, route registries, MCP contracts, OpenAPI, validators, bounds, and append-only storage invariants each have explicit source-of-truth files in `services/runtime/CLAUDE.md`; update the anchor rather than duplicating contract state.
- **Docs changes are guarded:** when changing authority docs, run `./scripts/check-docs.sh`.
- **Root scripts are stable entrypoints, not a dumping ground for logic:** keep reusable parsing, validation, diagnostics, and similar product logic in TypeScript modules or workspace packages.
- **Generated evidence stays local:** product-health, product-doctor, Local Edition, and proof artifacts belong under ignored `.tmp/`, `dist/`, or runtime-data paths; never commit generated env files or proof bundles.
- **Runtime product-contract changes need changelog coverage:** update `services/runtime/CHANGELOG.md` under `[Unreleased]` when a Runtime change materially affects repo shape or product contract.
- **Slice done criteria:** a slice is complete when its e2e passes against `docker compose up`, `bun run check` is green, `bun run check:db` is also green if the slice touches a DB-backed path, and `CHANGELOG.md` is updated if repo shape or product contract changed.
- **Contracts are executable:** schemas under `contracts/` are enforced through the shared runtime validator used by both HTTP and MCP — they are never doc-only.
- **AI-team workflow is documented:** for Datacore-coordinated work, follow [services/runtime/docs/playbooks/team-of-specialists.md](../services/runtime/docs/playbooks/team-of-specialists.md).
- If the local CLI gateway is down, tell David: `Gateway appears down — please run gateway-restart`.

## Memory Access Patterns (Lazy / Just-In-Time Context)

When you need project context beyond what is already in the immediate task, prefer the cheapest Runtime tool that answers the question. Cost order (cheapest first):

1. `datacore:search` with `retrieval: "memory"` — single FTS query
2. `datacore:warm_start` — project-scoped preamble for mid-task reorientation
3. `datacore:front_door_briefing` — full operator-side context; only when search and warm_start cannot answer

Do not re-fetch `front_door_briefing` repeatedly. Use it once at task start; for subsequent context needs use search. The pre-loaded briefing covers what to do NEXT; targeted search covers WHY/HISTORY.

The canonical, machine-readable list lives in `front_door_briefing.role_guidance.memory_access_patterns.recipes`. Pull recipes from there at runtime rather than memorizing them — additions to the contract propagate to every consumer.

### Review-phase specific patterns

- Find the implementer's handoff notes for the task under review: `datacore:search(query="handoff", retrieval="memory", type="note", task_id="<task>")`. Reviewers should ALWAYS check for handoff notes before starting — implementers leave rejected approaches, found constraints, and known issues in these notes.
- Find prior review verdicts on similar tasks: `datacore:search(query="<topic>", retrieval="memory", type="lesson")` and filter by `source` matching past reviewer identities.
- Find prior decisions that constrain the current review: `datacore:search(query="<topic>", retrieval="memory", type="decision")`.

### Writing review handoff notes

When the review concludes "rework needed" with specific items, write a handoff note for the rework implementer BEFORE the formal review verdict:

```text
datacore:log_event(
  type="note",
  source="<your_reviewer_agent_id>",
  content="Rework items: (1) <specific issue>, (2) <specific issue>, (3) <consideration>.",
  context={ task_id: "<task>", directed_to: "rework", tag: "handoff", phase: "review" }
)
```

This gives the rework implementer a concrete starting point beyond the review verdict text.

Notes are for actionable handoff content (specific items, constraints, rejected approaches), NOT running commentary on the review process itself.

Full details: [../docs/product/phase-5-lazy-memory-guide.md](../docs/product/phase-5-lazy-memory-guide.md), [../docs/product/phase-8-handoff-scratchpad.md](../docs/product/phase-8-handoff-scratchpad.md).
