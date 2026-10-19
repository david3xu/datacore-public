# Datacore Runtime Directory Map

This is the chosen starting structure for the new Datacore product repository.

## Principles behind the structure

1. **The product name stays Datacore.**
2. **The repository name can be implementation-specific.**
3. **The repo is not a monorepo on day one.**
4. **The runtime is a modular TypeScript/Bun service, not a pile of feature scripts.**
5. **The three v1 product capabilities stay visible in the tree, with
   supporting modules beside them when earned.**
6. **Deployment mode and backend choice stay separate.**

## Tree

```text
services/runtime/
├── src/
│   ├── app/                      # startup wiring, runtime lifecycle
│   ├── platform/                 # config, identity, events, pipeline, health
│   ├── transport/                # mcp, http, cli surfaces
│   ├── features/
│   │   ├── memory/               # shared memory, search, audit trail
│   │   ├── context/              # warm-start context assembly
│   │   ├── tasks/                # task state and handoff
│   │   ├── facts/                # derived fact projection/read surface
│   │   └── questions/            # question/answer inbox read-model
│   ├── adapters/                 # storage, search, model backends
│   └── admin/                    # migrate, backup, diagnostics
├── contracts/                    # external API and event contracts
├── deploy/                       # compose, docker, terraform
├── examples/                     # user examples and reference installs
├── docs/                         # product, operations, architecture
├── tests/                        # integration, e2e, fixtures
└── scripts/                      # local dev and release helpers
```

## Why this is the right starting point

- `src/features/` makes the three v1 product promises explicit while
  still allowing supporting services like `facts/` and `questions/`
  to exist as separate modules once the slices earn them
- `src/platform/` stays thin and shared
- `src/adapters/` prevents storage/model lock-in
- `deploy/compose/` makes the first install path a first-class artifact
- `contracts/` keeps MCP and HTTP shapes explicit from day one

## Orthogonal runtime choices

Two product choices should stay visible in the structure:

ChoiceLives inExamples**Deployment mode**`deploy/` + operations docsLocal, Private, Enterprise**Backend selection**`src/adapters/` + runtime configPostgres, SQLite, Cosmos, Azure AI Search

That means a local install can still use Postgres, and a private deployment can still use Cosmos, without changing feature semantics.

## Useful root artifacts

The runtime root should also carry a small set of operational files that help the repository ship cleanly:

- `README.md` for repo overview and the naming contract
- `SETUP.md` for the customer-first install path
- `SECURITY.md` for the vulnerability disclosure process
- `PRIVACY.md` for the customer-facing data-custody contract
- `AGENTS.md` for repo-specific agent guardrails
- `CLAUDE.md` for Claude-specific repo guidance
- `plan.md` for committed implementation order and slice discipline
- `CHANGELOG.md` for pre-launch progress tracking
- `package.json` for the runtime declaration and the `bun run check` surface
- `tsconfig.json` for the strict TypeScript baseline

## Design-level docs inside `docs/`

`docs/` holds the internal design surface. Each subtree has a specific job:

- `docs/product/` — what the product is and is not, and what ships when (`vision.md`, `v1-scope.md`)
- `docs/architecture/` — how the runtime is shaped (`DIRECTORY.md`, `event-model.md`, `adapter-contract.md`, `api-surface.md`)
- `docs/operations/` — running the product in production (`backup-and-restore.md`, `observability.md`, `release.md`, and future incident docs)
- `docs/decisions/` — Architecture Decision Records capturing choices that should not be re-litigated without cause; see `docs/decisions/README.md`
- `docs/archive/` — historical review evidence and superseded local notes that should not compete with active runtime authority

Design docs are fresh, runtime-specific writing, not copies of the legacy `../datacore/docs/design/` material. The legacy tree remains a reference but is not the source of truth for this repo.

## Locked names (source of truth)

Every value below is fixed and should not be renamed without a `docs/decisions/` entry. [README.md](http://README.md) carries the customer-facing version of this table; this is the architecture-anchor copy.

ThingLocked valueProduct name**Datacore**Repository`datacore-runtime`Server binary / container`datacore`Env var prefix`DATACORE_`Host config/data dir`~/.datacore`Container data dir`/var/lib/datacore`Docker image`DATACORE_IMAGE` (operator-selected; local default `datacore:<version>`)Default HTTP / MCP port`43123`MCP endpoint`/mcp` (Streamable HTTP)HTTP API prefix`/api/v1`Health / ready endpoints`/health`, `/ready`v1 storage backendPostgres (customer-owned)v1 search backendPostgres FTSv1.1+ private storageAzure Cosmos DBv1.1+ private searchAzure AI SearchRuntimeTypeScript on BunPrimary install pathDocker Compose

## What we are intentionally not doing

- no microservices
- no plugin marketplace
- no deep framework package split
- no separate repo for every subsystem
- no hidden feature logic in `utils/`

> **Note on the sibling design draft.** An older sibling design draft
> (`../datacore/docs/design/architecture/22-runtime-v1-directory.md`,
> status "DRAFT RECOMMENDATION — pending CEO approval") proposes a
> deep-package layout under `src/features/memory/{model,service,
> repository,handlers}/` and similar for `context/` and `tasks/`. This
> repo's `DIRECTORY.md` is the canonical layout; the flat-file shape
> here supersedes that draft. Empty placeholder directories matching
> the draft's deep layout existed in early scaffolding and were
> deleted; an invariant test
> (`tests/invariants/static/empty-dirs.test.ts`) prevents them from
> reappearing. If the sibling draft is ever revised, this note can
> be removed.

If a future capability is not shared by at least two feature modules, it does not belong in `src/platform/`.

## Deliberately excluded from v1 (with reason)

These are specific patterns reviewed and left out. Each exclusion is a choice, not an oversight; revisiting requires a `docs/decisions/` entry.

- **No** `DATACORE_MODE` **switch.** Deployment mode lives structurally in `deploy/`; backend choice lives in `DATACORE_STORAGE_BACKEND` and `DATACORE_SEARCH_BACKEND`. Collapsing them into a single mode variable would mask the orthogonality the repo is built around.
- **No monorepo or framework kernel package.** Single repo, flat `src/`. A framework layer below the product is a Phase 2+ decision, made only when paying customers demand extensibility.
- **No SQLite-as-default framing.** SQLite is a planned adapter, not the product identity. The default runtime is Local deployment with a Postgres backend.
- **`LICENSE` and `Dockerfile`** are now committed; see [ADR 0005](../../../../docs/decisions/0005-commercial-distribution-and-runtime-packaging.md). This source snapshot is MIT licensed; compiled runtime packaging remains available with a multi-stage Bun-on-Alpine container.
- **No host-exposed Postgres port by default.** The bundled compose keeps Postgres reachable only over the docker network to preserve the customer-owned data boundary.
