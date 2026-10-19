# Datacore Gateway

The **control plane** of the Datacore platform.

## Status

MVP implementation started.

This repo now contains the first vertical slice of the Gateway MVP plus
the first supportability slice:

1. one normalized HTTP ingress: `POST /v1/requests`
2. Runtime-backed caller identity resolution via `GET /api/v1/auth/resolve`
3. bounded in-memory auth cache
4. per-agent provider/model allowlist policy loaded from a JSON file
5. two upstream provider adapters:
   - `mock` for contract-local tests
   - `openai-compatible` as the first real upstream adapter
6. Runtime audit emission for `gateway_request_recorded`,
   `gateway_policy_denied`, and `gateway_usage_recorded`
7. `/health` and `/ready`
8. operator quickstart, compose bundle, and Runtime compatibility proof

### Runtime-side triggers — DONE

The Runtime-side preconditions for Gateway implementation are now
closed:

1. ADRs 0009, 0010, 0011 are Accepted (dated 2026-04-26 in
   `../../docs/decisions/`).
2. Runtime Platform-2 landed the four `gateway_*` event schemas under
   `packages/platform-contracts/contracts/audit-events/` and one e2e proves a
   Gateway-shaped event append through HTTP and MCP.
3. ADR 0008 per-agent identity is closed in Runtime `[Unreleased]`
   (formerly tracked as `DCR-IDENTITY-1`): the platform auth contract
   now lives at `packages/platform-contracts/contracts/auth/_auth.json`,
   no-auth-bypass invariant is covered, and the forwarded-identity
   OpenAPI surface is in place.

### Gateway-side trigger — CLOSED FOR MVP START

4. ADR 0001 is now recorded under `docs/decisions/` and pins the first
   shipped choices:
    - normalized HTTP ingress only
    - file-backed provider/model allowlist
    - mock provider adapter
    - bounded retry with visible degraded mode for Runtime audit writes
5. ADR 0002 records the first real provider adapter choice:
   `openai-compatible`

This closes the "implementation may begin" gate. It does **not** mean
Gateway is feature-complete; it means the repo now has a committed MVP
shape.

## What this component is

Gateway does five things:

1. Authenticates the caller
2. Resolves the effective agent identity (per-agent token with
   optional forwarded identity per ADR 0008)
3. Evaluates egress policy
4. Forwards allowed traffic to a configured upstream provider adapter
5. Writes governance and usage outcomes to Runtime as structured
   audit events (`gateway_request_recorded`, `gateway_policy_denied`,
   `gateway_usage_recorded`, optionally `gateway_redaction_applied`)

`POST /v1/requests` also accepts an optional passive lifecycle context:

- `context.phase`
- `context.task_id`

When present, Gateway carries those fields into the
`gateway_usage_recorded` audit event so Runtime-side search/audit can
relate model usage back to lifecycle work without Gateway enforcing any
lifecycle policy of its own.

Current lifecycle/session boundary:

- Gateway can enrich lifecycle observability passively
- Gateway does **not** own review gates, worker routing, or worker
  session continuity
- the first resumed-session bundle (`DCP-AI7`…`DCP-AI12`) does not make
  Gateway a session store or worker orchestrator

It is not a memory store, not a workflow orchestrator, not "the old
CLI proxy with better branding," and not a generic API gateway. It
governs **model egress**. Coordinator and Gateway never call each
other directly; both authenticate as themselves against Runtime.

## Where to read

| Topic | Source |
| --- | --- |
| Active implementation plan and roadmap | `plan.md` |
| Binding design (responsibility, internal subsystems, runtime contracts) | `../../docs/architecture/component-interaction-model.md`, `../../docs/decisions/0010-platform-deploy-topology-and-component-discovery.md`, `../../docs/decisions/0011-independent-component-versioning-and-platform-compatibility-matrix.md`, `../../docs/decisions/0013-gateway-client-entry-posture.md`, and `docs/decisions/0001-gateway-mvp-alignment.md` |
| Cross-component ADRs | `../../docs/decisions/0008…0012` |
| Platform plan (cross-component build order + compatibility matrix) | `../../plan.md` |
| Universal agent rules | `AGENTS.md` (symlink to `~/Developer/AGENTS.md`) |

## Runtime + provider configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATACORE_RUNTIME_URL` | yes | Runtime base URL used for auth resolution and audit writes |
| `DATACORE_RUNTIME_BEARER_TOKEN` | yes | Gateway's own per-agent Runtime bearer token |
| `DATACORE_GATEWAY_POLICY_PATH` | yes | JSON allowlist policy file |
| `DATACORE_GATEWAY_PROVIDER_ADAPTER` | no | `mock` (default) or `openai-compatible` |
| `DATACORE_GATEWAY_PROVIDER_API_KEY` | with `openai-compatible` | bearer token sent to the upstream provider |
| `DATACORE_GATEWAY_PROVIDER_BASE_URL` | with `openai-compatible` | upstream provider base URL |
| `DATACORE_GATEWAY_PROVIDER_REQUEST_PATH` | no | upstream request path (default `/v1/chat/completions`) |
| `DATACORE_GATEWAY_PROVIDER_TIMEOUT_MS` | no | upstream timeout in ms (default `30000`) |
| `DATACORE_HTTP_PORT` | no | HTTP listen port (default `4210`) |
| `DATACORE_GATEWAY_AGENT_ID` | no | Runtime identity expected for the Gateway bearer (default `datacore-gateway`) |
| `DATACORE_GATEWAY_AUTH_CACHE_TTL_SECONDS` | no | caller auth cache TTL (default `30`) |
| `DATACORE_GATEWAY_AUTH_CACHE_MAX_ENTRIES` | no | caller auth cache size (default `256`) |
| `DATACORE_GATEWAY_AUDIT_RETRY_ATTEMPTS` | no | bounded Runtime audit retry count (default `3`) |
| `DATACORE_GATEWAY_AUDIT_RETRY_DELAY_MS` | no | delay between Runtime audit retries (default `200`) |
| `DATACORE_RUNTIME_CA_CERT_PATH` | no | CA certificate file for HTTPS Runtime deployments |

An example policy lives at `config/policy.example.json`.

## Compatibility status

Gateway now has a machine-readable Runtime compatibility manifest and a
root proof workflow under `.github/workflows/gateway-runtime-compatibility.yml`.
The Runtime + Gateway row is **`supported`** at externally tagged Runtime
**`v0.1.14`** (2026-05-31, `DCP-MIG15`). In-tree Runtime release head is
**`0.1.65`**; compatibility rows are not auto-promoted to the release head.

## What lives here now

- `src/` — Bun + TypeScript implementation (per platform doc default)
- `tests/unit/` — policy, cache, and service tests that run without an
  external Runtime database
- `tests/runtime/` — Runtime HTTP contract wiring tests for the assembled Gateway app
- `support/` — local-only helpers such as the OpenAI-compatible stub provider
- `docs/operations/` — operator runbook and quickstart
- `compatibility/` — Runtime + Gateway tuple manifest
- `scripts/` — executable quickstart and compatibility proofs
- `deploy/compose/` — local Runtime + Gateway bundle
- `docs/decisions/` — Gateway-internal ADRs (cross-component ADRs
   stay at platform level)
- `plan.md` — implementation-level plan for the MVP slice and next work

## Local commands

| Command | Purpose |
| --- | --- |
| `bun run dev` | run the Gateway |
| `bun run test` | run unit/non-Runtime integration tests |
| `bun run test:runtime` | run Gateway/Runtime HTTP contract tests |
| `bun run check` | typecheck + default test suite |
| `bun run quickstart-proof` | boot the local Runtime + Gateway bundle and prove allow + deny paths |
| `bun run runtime-compatibility-proof` | prove the declared Runtime + Gateway tuple against a Runtime source/image input |
