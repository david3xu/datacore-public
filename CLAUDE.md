> Public source snapshot: [ADR 0030](docs/decisions/0030-mit-public-source-snapshot.md) governs licensing. Private operating records are excluded; references to past deployments do not establish readiness of this copy.

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Read order

1. `README.md` — what this repo is (staging-shell monorepo for one product, three services).
2. `AGENTS.md` — universal agent contract: repo shape, support status, toolchain, doc authority, repo-specific constraints. Binding.
3. `plan.md` — cross-component sequencing and status. If a doc disagrees with `plan.md`, treat the doc as stale.
4. `docs/documentation-map.md` — authoritative index of which file owns which topic. Use it instead of guessing.
5. Service-local files only when the task is component-local: `services/runtime/CLAUDE.md` and `services/runtime/AGENTS.md` carry deeper Runtime rules (including the contract-anchor table). `services/coordinator/AGENTS.md` and `services/gateway/AGENTS.md` carry the equivalent for those services (neither has a service-local `CLAUDE.md` yet).

`.github/copilot-instructions.md` mirrors the Copilot version of these rules and is a useful quick reference. `docs/architecture/code-map.md` is the navigation aid for mapping architecture onto source files.

## Architecture in one screen

Datacore is **one product** implemented as three internal services plus shared workspace packages. End-to-end product flow:

`Human -> Claude Desktop / Claude Code / VS Code extension -> Runtime -> Coordinator -> Worker -> Gateway -> upstream model provider`

| Surface | Responsibility |
| --- | --- |
| `services/runtime` | Sole system of record: memory, tasks, audit, search, lifecycle. Exposes MCP and HTTP. |
| `services/coordinator` | Polls Runtime for runnable work, claims leases, dispatches workers, writes coordination evidence back to Runtime. |
| `services/gateway` | Governs model egress: identity, allowlist policy, provider calls, governance/usage events back to Runtime. |
| `clients/vscode-extension` | Active VS Code front-door client (chat-first shell talking to Runtime); see `docs/product/vscode-client/README.md`. |
| `packages/*` | Shared contracts, Runtime client, lifecycle vocabulary, operator diagnostics, memory tooling, script guards, test support. |
| `scripts/`, `docker-compose.yml`, `.github/workflows/` | Product-plane operator entrypoints, proofs, compatibility evidence. |
| `deploy/`, `infra/`, `ops/` | Supported deploy topology assets (Local Edition, host worker bridge, compose), hosted-profile Bicep, and ops-only assets that are not product source. |

Locked boundaries (from `docs/architecture/component-interaction-model.md`):

- Runtime is the **only** system of record.
- Coordinator and Gateway are Runtime clients, not peer control planes — they do **not** call each other directly.
- Worker outcomes and Gateway governance evidence flow back into Runtime.
- Front-door tools talk to Runtime first; Coordinator wakes workers from Runtime truth.
- VS Code is a Runtime front door, not a control plane: use published Runtime contracts, do not import `services/runtime/src`, and do not call Coordinator/Gateway/workers directly.
- Binding dependency direction: `transport -> app -> features -> platform/adapters -> storage`.
- No single service proves product readiness alone — that's the root proof surface.

`services/shared/` is retired and no longer in tree — do not reintroduce it; the package-boundary guard fails on any import from that path. Cross-service JSON contracts and reusable implementation code both belong in `packages/`. Root `tests/` is repo-level test code; executable proof harnesses live under `proofs/<name>/`, most fronted by a thin `scripts/prove-<name>.sh` wrapper. Four are not: `full-platform`, `front-door`, `compatibility`, and `local-edition` are driven by differently-named root scripts (`full-platform-proof.sh`, `front-door-proof.sh`, `full-platform-compatibility-proof.sh`, `prove-local-edition-bundle.sh` / `verify-local-edition-bundle.sh`). Check `ls scripts/` rather than assuming the `prove-` prefix.

`packages/vscode-extension` was the superseded prototype and is fully removed (no tracked files remain). Do not reintroduce it — extend `clients/vscode-extension`.

## Where to start reading code

| Surface | Composition root |
| --- | --- |
| Runtime process | `services/runtime/src/index.ts`, `src/app/server.ts`, `src/app/runtime.ts` |
| Runtime route/MCP authority | `services/runtime/src/platform/contracts/endpoints.ts`, `packages/runtime-contracts/runtime-http-paths.ts`, `packages/runtime-contracts/runtime-mcp.ts` |
| Coordinator | `services/coordinator/src/index.ts`, `src/app/runtime.ts`; dispatch in `src/executor/cli.ts` |
| Gateway | `services/gateway/src/index.ts`, `src/gateway/runtime.ts` |
| VS Code client | `clients/vscode-extension/src/extension.ts`, `src/chat/`, `src/runtime/` |
| Host worker bridge (deploy adapter) | `deploy/host-worker-bridge/src/bridge.ts` |
| Local Edition (installer/doctor/dashboard) | `deploy/local-edition/support/` (~100 modules); bundle build in `deploy/local-edition/bundle/build.ts` |
| Agent trace bundle | `packages/operator-diagnostics/src/agent-trace-bundle/` (`main.ts`, `render.ts`) |

## Local Edition is a real code surface, not just deploy assets

`deploy/local-edition/` is the customer-install topology and holds roughly a hundred TypeScript modules
under `support/` plus its **own** `docker-compose.yml`. Two consequences that are easy to get wrong:

- `deploy/` is **not** a Bun workspace (root `workspaces` is `clients/*`, `services/*`, `packages/*` only),
  so its ~32 test files are not picked up by `bun run test:packages`. They run only because
  `packages/operator-diagnostics/src/product-health/lanes.ts` enumerates them by explicit path in the
  `local edition support tests` gate. **Adding a `support/*.test.ts` file does not make it run — add it to
  that gate's command too, or it is dead weight.**
- The `.sh` files in `deploy/local-edition/` are 7-9 line shims that `exec bun` into `support/*.ts`
  (same pattern as `scripts/agent-trace-bundle.sh` -> `@datacore/operator-diagnostics/agent-trace-bundle`).
  That is the enforced shape of the language policy: put logic in the `.ts`, keep the wrapper thin.

`deploy/local-edition/docker-compose.yml` is the installed-customer stack; the **root** `docker-compose.yml`
is the developer stack. Don't edit one meaning the other.

## Runtime invariants (do not change without an ADR)

Runtime is one Bun process on port `43123`, serving HTTP at `/api/v1` and MCP (Streamable HTTP) at `/mcp`; both transports route through the same app/feature services and the same Ajv validator. Env prefix `DATACORE_`, host config dir `~/.datacore`, container data dir `/var/lib/datacore`, health/readiness at `/health` and `/ready`, storage and search on Postgres + Postgres FTS with the append-only invariant enforced by the `datacore_prevent_event_mutation` trigger.

Contracts are executable, not doc-only, and they are service-local: `services/runtime/contracts/` (`event-schemas/`, `http/openapi.yaml`, `mcp/*.json`) plus `packages/platform-contracts/contracts/` (audit events, auth). There is no root `contracts/` directory. When changing anything contract-shaped in Runtime (event vocabulary, route registry, MCP tool surface, OpenAPI, bounds), edit the named anchor in the table in `services/runtime/CLAUDE.md` rather than duplicating contract state — `bun run audit drift` is what catches violations.

`packages/runtime-contracts` is consumed by explicit subpath (`@datacore/runtime-contracts/runtime-http-paths`,
`/worker-fleet-state`, …), not by deep relative import. Each module is therefore **three** files that must land
together: the implementation at `src/<name>.ts`, a one-line root shim `<name>.ts` containing
`export * from "./src/<name>.ts";`, and an `exports` entry in that package's `package.json`. Add a `src/` module
alone and every consumer's import fails to resolve.

## Common commands

Workspace install must run from the repo root before other checks:

```bash
bun run install:workspace          # supported install path; cleans stale nested node_modules
bun run install:workspace:update   # only when intentionally updating root bun.lock
bun run test:packages              # all workspace packages
bun run proof:memory               # executable proof for memory compression
```

Repo-level gates:

```bash
./scripts/check-docs.sh                  # required when touching authority docs
./scripts/product-health.sh --quick      # standard repo-level readiness gate
./scripts/product-health.sh --quick --ci # same, but warning gates fail the run
./scripts/product-health.sh --all        # broader: artifact, local-edition, release
./scripts/full-platform-proof.sh         # full three-service topology proof
```

`product-health.sh --quick` is the umbrella, not a smoke test: its gate list
(`packages/operator-diagnostics/src/product-health/lanes.ts`) already includes every guard below,
all three service typechecks, Coordinator/Gateway tests, Runtime `audit drift`, and `bun test packages`.
It is **not** a superset of the per-service lanes: its Runtime gate is the fast subset
(`bun test tests/platform tests/invariants/static`), so it skips the integration tests in Runtime's own
`bun run test`, and it never runs a DB-backed lane. Touching Runtime still means
`cd services/runtime && bun run check` (and `check:db` for DB paths) on top of `--quick`.
Run a single guard directly only to check one rule fast:

```bash
./scripts/check-doc-commands.sh              # every command named in docs resolves
./scripts/docs-audit.sh --strict-index       # doc link graph vs documentation-map
./scripts/check-language-policy.sh           # TypeScript-on-Bun policy
./scripts/check-script-boundaries.sh         # every root script classified; no .ts under scripts/
./scripts/check-package-boundaries.sh        # package/service ownership + retired-path imports
./scripts/check-endpoint-literals.sh         # G1 ratchet: no new loopback endpoint literals
./scripts/check-hosted-target-readiness.sh   # G2: proofs safe to point at a hosted target
```

Per-service lanes (run from inside the service):

```bash
cd services/runtime && bun run check          # tsc --noEmit + audit drift + self-contained tests
cd services/runtime && bun run check:db       # DB-backed lane; needs DATACORE_TEST_DATABASE_URL
# scripts/test-with-db.sh provisions a throwaway Postgres for that lane. It ALWAYS recreates the
# container on purpose: the DB suites are not idempotent across runs (a reused database yields ~10
# false failures). Needs DATACORE_TEST_DB_CONTAINER / _PORT / _IMAGE set; it fails loud if unset.
cd services/runtime && bun run audit drift    # standalone contract/surface-parity/vocab drift check
cd services/runtime && bun run generate:contracts  # regenerate derived API-surface/OpenAPI artifacts
cd services/runtime && bun run dev            # hot-reload dev server on 43123
cd services/runtime && bun run build
cd services/runtime && bun run test:e2e:slice1
cd services/runtime && bun run build:customer-bundle   # Local Edition bundle

cd services/coordinator && bun run check
cd services/gateway && bun run check
cd services/gateway && bun run test:runtime

cd clients/vscode-extension && bun run check     # typecheck
cd clients/vscode-extension && bun run compile   # bundle the extension
```

Single test (works for any service or package) — run it from the owning workspace:

```bash
bun test <path-to-test-file>
```

Running the stack locally — `docker-compose.yml` is the product root entrypoint. Runtime and Postgres
are always present; Coordinator and Gateway sit behind compose profiles:

```bash
bash scripts/bootstrap-platform.sh              # mints identities, writes service env files, boots the stack
docker compose --profile coordinator --profile gateway up
bash scripts/start-host-worker-bridge.sh        # host-local worker bridge (see deploy/host-worker-bridge/)
```

Front-door / MCP wiring is repo-owned — use these scripts, do not hand-edit Claude client configs:

```bash
bash scripts/basic-local-entry/setup.sh
bash scripts/claude-desktop-config/write.sh --apply
bash scripts/connect-claude-code.sh
bash scripts/claude-desktop-config/verify.sh
bash scripts/prove-basic-local-entry.sh
bash scripts/front-door-proof.sh
```

There is no standalone lint script. The static gate is `tsc --noEmit`, wrapped by each service's `bun run check`. Most workspace packages expose `bun test`; `observability`, `operator-diagnostics`, `worker-runtime`, and `workspace-tooling` also expose `typecheck`. Runtime also owns standalone release-evidence lanes not listed above — `release-bar`, `upgrade-proof`, `rotate-proof`, `backup-restore-proof`, `observability-proof`, `operator-cli-proof` — read `services/runtime/package.json` rather than guessing their names.

CI proves workspace packages before Runtime DB tests. Mirror that order locally for cross-cutting changes: `bun run test:packages`, then the affected service lane.

## Repo-specific constraints

- **Language policy is binding.** Maintained product logic is TypeScript-on-Bun. Bash is only for thin process boundaries and operator wrappers. Do not add new Python product logic without a superseding ADR.
- **DB-backed Runtime lanes fail loud.** When a change touches Runtime DB paths, run `bun run check:db` — do not silently skip it.
- **Slice done criteria.** A slice is done when its e2e passes against `docker compose up`, `bun run check` is green, `bun run check:db` is green if a DB-backed path was touched, and `services/runtime/CHANGELOG.md` `[Unreleased]` is updated if repo shape or product contract changed.
- **Monorepo-local execution is the supported path.** Do not depend on sibling checkouts, split repos, or service-local lockfiles for normal build/proof/CI work.
- **Pick the owning surface by responsibility, not by convenience.** Canonical state, lifecycle rules, public contracts, and identity/auth truth belong in Runtime; polling, claims, dispatch, retries, and executor profiles belong in Coordinator; provider adapters, allow/deny policy, and model-usage audit metadata belong in Gateway; shared schemas, clients, vocabulary, diagnostics, and reusable boundary-safe helpers belong in `packages/*`.
- **Package boundaries are API commitments.** Use `workspace:*` for internal deps. Don't promote helpers to `packages/` until reuse or contract stability justifies it. Keep Runtime-only business rules in Runtime.
- **Root scripts are stable entrypoints, not a logic dumping ground.** Push reusable parsing/validation/diagnostics into TypeScript modules or workspace packages (e.g. `packages/operator-diagnostics`, `packages/script-boundary-guards`).
- **`target/` and `sdks/` are vestigial.** `target/` is a gitignored Rust build cache and `sdks/` has no
  tracked files. Neither is product source — don't read them for context or wire anything to them.
- **Generated evidence stays local.** Product-health, product-doctor, Local Edition, proof artifacts, generated env files, and bearer tokens belong under ignored `.tmp/`, `dist/`, or runtime-data paths. Never commit them.
- **Doc authority order:** `plan.md` + accepted ADRs in `docs/decisions/` + `docs/documentation-map.md` are authoritative. If a doc conflicts, update or demote it in the same change rather than adding a competing surface. Adding a new top-level doc under `docs/product/` or `docs/operations/` requires updating `docs/documentation-map.md` and `scripts/check-docs.sh` together.
- **Cross-component contracts are plan-owned.** A change touching any contract in `plan.md`'s cross-component contract table must update `plan.md` in the same change.
- **Staging-shell vs live.** Distinguish current-truth docs from target-state docs. The supported staging authority is this repo; `datacore-platform` is the live MCP-facing system, and the legacy AI-team office at `~/Developer/datacore` is retired. Imported `services/*` READMEs do not override root authority docs.
- **Compatibility tuples are not auto-promoted.** Runnable compose/proof surfaces ≠ supported support rows. `services/coordinator/compatibility/runtime-coordinator.json` is the only supported multi-service tuple today; `compatibility/full-platform.json` is still `unsupported`.
- **Packaging changes must prove the actual image/module path** the service runs, not just that a build command completes.

## Hosted (Azure) profile

This machine uses Azure-hosted DataCore (`dcp2`); Local Edition is disabled
here. ADR 0025 (`docs/decisions/0025-azure-hybrid-core-service-hosting.md`,
accepted) governs the hosted topology, with ADRs 0026–0028 governing the
dispatch path. `infra/README.md` is the current infrastructure and worker
bootstrap guide. The last checked deployed revisions are recorded in Stage 5
of `docs/architecture/codebase-remediation-plan.md`. The old target-state and
cost snapshots are preserved at `docs/archive/architecture/azure-hybrid-deployment-plan.md`
and `docs/archive/operations/azure-workload-plan.md`; they are historical, not
current deployment or billing authority.

`infra/` holds the Bicep. It is parameterised throughout: no resource name or region is a literal in a `.bicep` file. `infra/modules/existing-resources.bicep` declares the already-provisioned Postgres server and Key Vault as `existing` and must never create or delete them. Directories are named by deployment profile (`hosted/`), not by migration phase.

Later accepted ADRs carry the couplings this profile had to break, and they govern the dispatch path:
0026 (Runtime-owned executor capability projection), 0027 (bridge *pulls* dispatch intents rather than
being called inbound), 0028 (Runtime-owned worker registry and presence). Workers stay on the local host
behind `deploy/host-worker-bridge/`; Coordinator does not reach into the host.

The detailed rollout gates in the archived hybrid deployment plan are a
historical checklist. Reconfirm relevant gates against the current scripts and
the deployed revision record before any hosted release. The endpoint-literal
(G1) and hosted-target-readiness (G2) ratchets still run in `--quick`; adding a
loopback literal or pointing a proof at a hosted target without the readiness
work will fail that lane.

## Getting project context (cheapest tool first)

This repo's own Runtime is where project history lives, so context comes from MCP tool calls, not from
re-reading the tree. Cost order, cheapest first — do not skip to the expensive one:

1. `datacore:search` with `retrieval: "memory"` — a single FTS query; roughly a tenth of a briefing's cost.
2. `datacore:warm_start` — project-scoped preamble, for mid-task reorientation.
3. `datacore:front_door_briefing` — full operator-side context. Only when the first two cannot answer, and
   once per task, not between every step.

The pre-loaded briefing covers what to do **next**; targeted search covers **why** and **history**. The
canonical recipe list is machine-readable at `front_door_briefing.role_guidance.memory_access_patterns.recipes`
— pull from there rather than memorizing, so contract additions propagate. Common shapes:

```text
datacore:search(query="<topic>",   retrieval="memory", type="decision")      # prior decisions
datacore:search(query="<problem>", retrieval="memory", type="lesson")        # prior lessons
datacore:search(query="<topic>",   retrieval="memory", source="<agent_id>")  # another worker's conclusions
```

At task pickup, **before** doing research, check for a handoff note left by the previous worker —
implementers record rejected approaches, discovered constraints, and known issues there:

```text
datacore:search(query="handoff", retrieval="memory", type="note", task_id="<current_task>")
```

Reviewers should always do this. When a review concludes "rework needed", write the handoff note for the
rework implementer *before* recording the formal verdict. The AI-team workflow itself is documented in
`services/runtime/docs/playbooks/team-of-specialists.md`.

If the local CLI gateway is down, that is a human escalation, not something to debug around or restart
yourself — a `PreToolUse` hook (`~/.claude/hooks/gateway-guard.sh`) blocks agent-initiated lifecycle
commands against the `com.syntion.cli-gateway` LaunchAgent by design. Tell David to run the restart command
the hook names.

## Worker evidence defaults

When working on implementation tasks in this repo, omitted `required_evidence` is **not** empty — Runtime materializes a default evidence set at create, and unsatisfied evidence blocks `lifecycle_readiness` / review auto-dispatch. See `AGENTS.md` §"Worker evidence defaults" for the binding details; don't copy the version label here, it drifts (the in-tree Runtime head is already `0.1.75`, ahead of the labels in `AGENTS.md` and `plan.md`).
