# Secrets Hygiene Audit — P3-2

Last updated: 2026-06-13

## Purpose

Wave-4 **P3-2** evidence: systematic review of Local Edition sidecar and
adjacent operator paths that write **logs**, **JSONL**, or **error text**,
with gaps closed or recorded as accepted residual risk in
`docs/security/threat-model.md`.

Method:

1. Static grep of sidecar sources (`cost-middleware`, `host-worker-bridge`,
   `handoff-orchestrator`) and shared `structured-log`.
2. Review of worker stdio redaction (`pipe-redacted.ts`) and status
   diagnostics (`datacore-status.ts`).
3. Automated invariants in
   `packages/workspace-tooling/src/secret-redaction/secrets-hygiene-invariants.test.ts`.

## Paths audited

| Path | Sink | Secret classes | Verdict |
| --- | --- | --- | --- |
| `packages/workspace-tooling/src/structured-log` | stderr + `$DATACORE_HOME/logs/*` | env values, bearer tokens, sensitive field names | **Mitigated** — P3-2 redaction layer |
| `packages/observability/src/litellm-cost-middleware.ts` | structured logs + `llm-usage.jsonl` | API keys, URLs, request bodies | **Mitigated** — no body logging; URL scrub; JSONL is usage metadata only |
| `packages/worker-runtime/src/handoff-orchestrator.ts` | structured logs + handoff JSON files | summaries (content, not keys) | **Accepted** — handoff files hold task context by design; OS user boundary |
| `deploy/host-worker-bridge/src/bridge.ts` | structured logs + worker run logs | Azure/LiteLLM keys in child stdio | **Mitigated** — `pipeRedacted` on worker streams |
| `deploy/local-edition/support/pipe-redacted.ts` | worker stdout/stderr tees | `SECRET_ENV_KEYS` | **Mitigated** — literal scrub before disk |
| `deploy/local-edition/support/datacore-status.ts` | operator JSON status | MCP bearer in `ps` command lines | **Mitigated** — `redactCommandLineSecrets` |
| `deploy/local-edition/support/install-datacore-local.ts` | install stderr | env values in stack traces | **Accepted** — rare; operator-local; no structured persistence |
| Upstream error passthrough (middleware 4xx/5xx bodies) | HTTP response to caller | provider error text | **Accepted** — returned to same caller that sent the request; not written to JSONL |

## Controls shipped in P3-2

### 1. Shared log redaction (`@datacore/workspace-tooling/secret-redaction`)

- Collects non-empty values for `LOG_SECRET_ENV_KEYS` (LiteLLM, Azure,
  bridge/runtime tokens, Postgres password, etc.).
- Scrubs literal secrets, `Bearer …` tokens, and URL query credentials from
  log messages and context objects.
- Masks object keys: `authorization`, `api_key`, `token`, `password`,
  `secret`, `bearer`, `x-api-key`, and related variants.

### 2. Structured log integration

`createComponentLogger` applies redaction to every `msg` and `context` field
before stderr/file append. All P2-2 sidecars inherit this automatically.

### 3. Middleware hardening

- Request URL logging uses shared `redactUrlQuerySecrets`.
- Startup log redacts `upstream_url` query credentials.
- JSONL `UsageRecord` remains metadata-only (tokens counts, model alias,
  worker session id) — no request/response payloads or keys.

## Findings closed

| ID | Finding | Resolution |
| --- | --- | --- |
| F1 | Structured log context could echo env secrets if a caller logged them verbatim | Redaction in `structured-log` emit path |
| F2 | Middleware duplicated URL scrub regex | Centralized in `secret-redaction` |
| F3 | `upstream_url` logged without query scrub on startup | `redactUrlQuerySecrets` on listen event |

## Accepted residual risk

| ID | Risk | Rationale |
| --- | --- | --- |
| R1 | Third-party CLIs (codex/copilot/claude) may log headers locally outside Datacore tee paths | Outside product log sinks; operator machine boundary |
| R2 | Handoff JSON files contain natural-language summaries | Required for Manager/Worker continuity; not credential storage |
| R3 | Install/restore scripts may print `error.message` containing paths | Ephemeral stderr; no JSONL persistence |
| R4 | Middleware forwards upstream error bodies to the HTTP client | Same trust domain as caller; not appended to operator logs |

## Re-audit triggers

Re-run this audit when:

- Adding a new sidecar or JSONL writer
- Logging request/response bodies or HTTP headers
- Extending `LOG_SECRET_ENV_KEYS` or worker `SECRET_ENV_KEYS`
- Changing handoff or backup tarball contents

Verification:

```bash
bun test packages/workspace-tooling/src/secret-redaction
bun test packages/workspace-tooling/src/structured-log
bun test packages/observability/tests/litellm-cost-middleware.test.ts
```
