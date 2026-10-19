# ADR 0003 — Single Source of Truth for HTTP and MCP Contracts

- **Status**: Accepted
- **Date**: 2026-04-24

## Context

`datacore-runtime` publishes four parallel descriptions of the same
surface:

- `contracts/http/openapi.yaml` — HTTP routes, request/response schemas
- `contracts/mcp/*.json` — MCP tool definitions and `inputSchema`s
- Runtime-owned `contracts/event-schemas/*.json` plus platform-owned
  `packages/platform-contracts/contracts/audit-events/*.json` — event envelope and
  per-type constraints
- `docs/architecture/api-surface.md` — narrative route tables

And three runtime enforcement points:

- `src/platform/events/envelope.ts` — ad-hoc validation against an
  inline `SUPPORTED_EVENT_TYPES` set and an inline
  `ALLOWED_APPEND_FIELDS` list
- `src/transport/http/index.ts` + handlers — route dispatch and
  `assertAllowedObjectFields` calls
- `src/transport/mcp/index.ts` — a second inline `SUPPORTED_EVENT_TYPES`
  enum inside `LOG_EVENT_INPUT_SCHEMA`, plus a parallel set of
  `assertAllowedObjectFields` calls

These seven artifacts describe one surface, but nothing binds them
together. The slice review at
`docs/archive/reviews/issues/slices-1-6-issues.md` surfaced concrete drift
symptoms that all trace back to this:

- **H3** — published JSON event schemas are not enforced at append;
  the runtime never loads them
- **M3** — the event-type enum is duplicated between `envelope.ts` and
  the MCP `log_event` input schema; adding a type requires touching
  both
- **L2** — the MCP `inputSchema` objects published via `tools/list`
  (`minLength`, `maximum`, `enum`, `additionalProperties: false`) are
  decorative; nothing validates against them
- **L5** — `/mcp` exists in the runtime but is absent from
  `openapi.yaml`; the hand-authored OpenAPI file is not a complete
  surface map

Prior CHANGELOG entries also show the cost of hand-authored drift:
"`/ready` OpenAPI now matches the shipped `{status, storage, search}`
response body", "Task HTTP OpenAPI request schemas now match the
shipped `POST /api/v1/tasks`", "`docs/architecture/api-surface.md` now
reflects the shipped HTTP routes and drops unimplemented endpoints".
Each of these was a fix for contract/runtime disagreement that made
it past review.

The pattern is consistent: whenever two hand-authored artifacts
describe the same thing, they diverge. Bugs surface at the seam.

## Decision

**Make the runtime the authority. Generate every published contract
and every narrative route table from it. Validate every request
against the same generated schemas. Fail CI on drift.**

Concretely:

1. **Runtime registries** become the single source of truth.
   - One HTTP route registry: path, method, auth requirement,
     request schema, response schemas per status, handler binding.
   - One MCP tool registry: tool name, input schema, output schema,
     service binding.
   - Shared domain vocabularies (supported event types, task lifecycle
     statuses, limit bounds, default port, service + version strings)
     live in one module and are imported by both registries and the
     services that enforce them.

2. **Published contracts become generated artifacts.**
   - `contracts/http/openapi.yaml` is generated from the HTTP
     registry.
   - `contracts/mcp/*.json` is generated from the MCP registry.
   - Runtime-owned `contracts/event-schemas/*.json` and
     platform-owned `packages/platform-contracts/contracts/audit-events/*.json` remain
     authored (these describe product semantics, not transport) but are
     imported by the registries, not paralleled by them.
   - `docs/architecture/api-surface.md` route tables are generated
     from the registries; narrative prose around the tables stays
     hand-authored.

3. **A single validator enforces those schemas at runtime.**
   - ajv (or equivalent) compiles every registered request schema
     once at startup.
   - Both HTTP handlers and MCP `tools/call` dispatch pass the
     incoming payload through the compiled validator before reaching
     any service method.
   - Ad-hoc helpers (`assertAllowedObjectFields`, inline enum sets,
     inline `readString`/`readInteger`) are deleted; the schema is
     the only gate.

4. **CI drift gates block merges that break the model.**
   - "Generated contracts are up to date" — a CI step regenerates and
     diffs; non-empty diff fails.
   - "Every runtime route comes from the registry" — a reflection
     test asserts there is no `request.method === "…"` branch outside
     the registered set.
   - "Every MCP tool in `tools/list` comes from the registry" —
     same test on the MCP side.
   - "No undocumented public route" — the router's effective route
     set equals the registry's.

5. **Authority boundaries are stated explicitly.**
   - Registry + code: authority for shape and behavior.
   - Generated contracts: the published artifact customers integrate
     against; never hand-edited.
   - `docs/architecture/api-surface.md` and similar: narrative only;
     any route mentioned must resolve to a registry entry.

## Accepted implementation (2026-04-24)

The ADR was accepted after slice 7 shipped the structural changes
below. Three aspects of the implementation diverged from the original
Decision section; they are documented here as the binding form of the
decision rather than edits to the Decision text above.

**Ajv is the single validator, not a hand-rolled one.**
`src/platform/contracts/schema-validation.ts` wraps Ajv; every
validation path in the runtime — event append (`envelope.ts`),
warm-start (`features/context/handlers.ts`), task HTTP
(`features/tasks/handlers.ts`), MCP tool dispatch
(`transport/mcp/index.ts`) — uses it. There is no second engine.

**MCP contracts are authored, not generated.**
`contracts/mcp/*.json` is the source of truth; `mcp-tools.ts` loads
those files and registers them both as the runtime dispatch set and as
the list published by `tools/list`. Generating them from a TypeScript
registry would have duplicated the same shape in two places and
inverted the authority. The runtime-is-authoritative goal is met by
loading directly.

**OpenAPI is hand-authored, guarded by drift gates.**
`contracts/http/openapi.yaml` stays hand-authored. Drift from the
runtime is caught structurally by `tests/platform/surface-parity.test.ts`
and `bun run audit drift`, which compares the set of routes the
runtime answers with the set the OpenAPI publishes. The narrative MCP
tool table and HTTP route table in `docs/architecture/api-surface.md`
are generated derivatives, emitted by `services/runtime/scripts/generate-contracts.ts`
from `contracts/mcp/*.json` and `src/platform/contracts/endpoints.ts`
and gated by `generate:contracts --check`.

Net effect: the three-pronged drift guard (runtime validator from
contracts, surface-parity reflection, audit-drift CI gate) achieves the
ADR's core claim — the runtime is the authority, published contracts do
not drift from it — without the full code-generator pipeline the
original Decision sketched.

## Consequences

### Positive

- The whole class of bug the slice review surfaced (H3, M3, L2, L5
  and several already-fixed CHANGELOG entries) becomes structurally
  impossible, not just fixed pointwise.
- Adding a new event type, a new MCP tool, or a new HTTP route is a
  one-place change.
- The published contracts stop being aspirational — a customer
  integrating against `openapi.yaml` or the MCP `inputSchema` gets
  exactly the runtime's behavior.
- The "MCP is the primary integration surface" commitment in
  `docs/product/v1-scope.md` becomes enforceable: MCP parity can be
  asserted against the registry rather than checked by eye.

### Negative

- Adds one dependency (ajv or equivalent) and a generation step to the
  build.
- Requires deleting working validation code (`assertAllowedObjectFields`
  and friends). Temporary double-enforcement during the migration is
  safe; permanent double-enforcement re-creates the drift problem and
  must not be allowed to settle in.
- Generated `openapi.yaml` may read differently from a carefully
  hand-authored one. A snapshot review on first generation is worth
  doing before locking the output.

### Neutral

- Runtime-owned `contracts/event-schemas/*.json` and platform-owned
  `packages/platform-contracts/contracts/audit-events/*.json` stay hand-authored. These
  describe product semantics (what an "event" is) rather than transport
  shape, and the registry imports them rather than regenerating them.
  Revisit if the event model itself starts drifting from its schemas.
- The generation step can be pre-commit, pre-push, or CI-only. The
  drift gate is the same either way.

## Alternatives considered

### A. Hand-author everything and rely on review

The status quo. Rejected because review has already missed five
contract/runtime disagreements that had to be fixed after the fact
(see CHANGELOG). The cost per miss is small but the failure mode is
silent — a customer relying on a published schema gets a runtime that
disagrees.

### B. Keep hand-authored contracts; add a runtime validator only

A partial fix: wire ajv into the runtime, validate against the
hand-authored schemas. Closes H3 and most of L2, but leaves the
underlying problem (two sources describing one surface) intact. M3
and L5 survive. The next review finds the next divergence.

### C. Generate runtime stubs from OpenAPI (contracts-first)

The mirror of this ADR's proposal — make the hand-authored contract
the source, generate the runtime off it. Rejected because it pushes
the authority outside the code, so the code stops being the place a
contributor reads to understand behavior. It also makes behavior
changes require an OpenAPI edit even when no contract has actually
changed, which discourages the vertical-slice discipline `plan.md` is
built on.

## References

- `docs/archive/reviews/issues/slices-1-6-issues.md` — H3, M3, L2, L5 trace to
  this decision
- `docs/product/v1-scope.md` — MCP as primary surface; task coordination
  as flagship module
- `plan.md` — the slice that implements this decision is tracked
  separately
- `CHANGELOG.md` — prior fixes for hand-authored drift (`/ready`
  OpenAPI, task request schemas, `api-surface.md` cleanup)

## Review triggers

Revisit this ADR if any of the following becomes true:

- Generation tooling imposes unacceptable friction (slow rebuilds,
  unreadable generated output, tooling instability).
- A contract artifact needs structure the runtime registry cannot
  express (e.g. vendor-specific OpenAPI extensions the registry
  doesn't model). In that case prefer extending the registry over
  hand-editing the generated file.
- The event-schema model itself starts drifting from its JSON
  schemas. Then the "event schemas stay hand-authored" carve-out in
  Consequences → Neutral must be reconsidered.
- A second transport (gRPC, websocket, something else) is added. The
  registry must absorb it on the same terms; if it can't, the model
  has failed.

## Subsequent hardening (post-acceptance)

After acceptance, the same single-source-of-truth pattern was applied
to three additional categories of duplication, each landing as a
self-contained pass with its own invariant test:

- **Bounds.** Numeric bounds shared across feature services
  (`LIMIT_DEFAULT`, `LIMIT_MAX`, warm-start defaults and maxima)
  were redeclared in three to four files. Consolidated into
  `src/platform/contracts/bounds.ts`; published `MAX_*` values now
  derive from the contracts at startup with cross-contract drift
  detection. Enforced by `tests/invariants/static/no-duplicate-bounds.test.ts`.
- **Endpoints.** Locked path values from `DIRECTORY.md` (`/api/v1`,
  `/mcp`, `/health`, `/ready`, port `43123`) were embedded as bare
  literals across the dispatcher. Consolidated into
  `src/platform/contracts/endpoints.ts` as a route registry; the
  HTTP transport dispatches by lookup against the registry, and the
  surface-parity / route-coverage tests reflect the registry rather
  than regex-matching the dispatcher source. Enforced by
  `tests/invariants/static/locked-names-not-hardcoded.test.ts`.
- **Dead code.** Conservative scan for unused exports and
  unreachable `.ts` files added as `bun run audit dead-code`; same
  scan participates in `bun run audit drift`. Enforced by
  `tests/invariants/static/no-dead-code.test.ts`.

These passes did not require ADR amendments — they apply the
already-Accepted decision to additional surfaces. Recording them here
so the relationship between ADR 0003 and the broader hardening trail
is explicit.
