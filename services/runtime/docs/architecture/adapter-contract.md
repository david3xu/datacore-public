# Adapter Contract

Datacore isolates replaceable infrastructure behind adapter interfaces.
Feature modules never talk to a concrete backend directly — they talk
to an interface that any concrete adapter under `src/adapters/<kind>/`
can satisfy.

## Three adapter kinds

| Kind      | Responsibility                                   | v1 default      | v1.1+ options               |
| --------- | ------------------------------------------------ | --------------- | --------------------------- |
| `storage` | Read and write event log and derived tables     | `postgres`      | `sqlite`, `cosmos`          |
| `search`  | Full-text and (future) semantic query           | `postgres-fts`  | `azure-ai-search`           |
| `models`  | LLM generation and embeddings (optional)        | one of `anthropic` / `openai` / `azure-openai` | — |

## Storage adapter

The executable storage contract lives in
`src/adapters/storage/contract.ts`.

An implementation must provide:

- `init()` — one-time adapter startup and schema/bootstrap work
- `append(event)` — persist one fully assembled event envelope
- `listRecent(filters)` — bounded event scan used by memory, audit, and
  warm-start
- `listTaskHistory(filters)` — bounded task-head selection plus event
  history replay input
- `listFacts(filters)` — read the derived facts projection
- `rebuildFactsProjection()` — rebuild the projection from the event log
- `eventCount()` / `projectedFactCount()` — operator-facing readiness
  counters
- `healthcheck()` — returns `{ healthy, detail }` for `/ready`

Storage adapters **must not**:

- accept or return partial envelopes (the platform layer assembles the
  envelope before append)
- expose an UPDATE or DELETE on the event log (append-only is enforced
  at the platform layer; adapters should also refuse at the SQL level
  where possible)
- call other adapters directly

## Search adapter

The executable search contract lives in
`src/adapters/search/contract.ts`.

An implementation must provide:

- `query(queryText, filters)` — return ranked event hits for the current
  backend
- `healthcheck()`

Search adapters **must not**:

- own the source of truth. The search index is always rebuildable from
  the event log.
- silently serve stale results. If staleness exists, the adapter must
  return a staleness signal alongside the result set.

## Model adapter

An implementation must provide:

- `generate(prompt, params)` — produce text, used for warm-start
  context assembly; required only if model-backed context is enabled
- `embed(text)` — optional, used only when the selected search
  backend supports vector queries

Model adapters **must**:

- use credentials supplied through customer-configured env vars, never
  hardcoded
- not retry silently on customer-credential failures — surface the
  failure so the customer can correct it
- never cache prompts or responses outside the request scope

## Lifecycle

- Storage adapters implement `init()` and are created through
  `src/adapters/storage/index.ts`.
- Search adapters are created through `src/adapters/search/index.ts`.
- Shared backend bootstrap lives in `src/adapters/index.ts`, which owns
  backend-specific resources such as connection pools and returns the
  contract-typed adapter runtime to `src/app/`.
- Runtime selection is by backend name at startup; feature modules do
  not import concrete adapter classes.

## Error taxonomy

Adapters surface errors in three classes:

| Class                | When                                                        | Caller behavior |
| -------------------- | ----------------------------------------------------------- | --------------- |
| `ConfigurationError` | Missing or invalid config                                   | Fail fast; surface to operator |
| `TransientError`     | Temporary infrastructure issue (network, timeout, lock)     | Feature may retry |
| `PermanentError`     | Request cannot be satisfied (not found, invalid input)      | Feature must not retry |

No adapter throws generic `Error`. Every throw is one of the three
classes above.

## Selection at runtime

`DATACORE_STORAGE_BACKEND` and `DATACORE_SEARCH_BACKEND` select the
concrete adapter at startup. The wiring happens in `src/adapters/`
through the adapter runtime plus the storage/search registries. `src/app/`,
feature modules, and transport modules depend only on contract
interfaces, never on concrete adapter module paths or backend client
libraries.
