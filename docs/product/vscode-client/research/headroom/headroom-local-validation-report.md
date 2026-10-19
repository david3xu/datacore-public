# Headroom Local Validation Report

Last updated: 2026-06-25

## Executive summary

This validation pass checked the earlier Headroom deep research against a local clone, rather than public pages only. The local source confirms the broad research direction: Headroom is useful as a comparator for adapter boundaries, visible token/cost accounting, a small MCP surface, local filesystem contracts, and eval-gated compression work.

The important correction is that the earlier clone limitation is now closed. The inspected repository is pinned at `90734b691a50669eaaae7c8739243e7bfc313326` on `main`. Source inspection also tightens the Datacore risk framing: Headroom's reversibility depends on local plaintext original-content storage plus later retrieval by hash, not lossless compression in the prompt itself. That makes retrieval availability, workspace scoping, deletion, and exact-detail evals critical for any Datacore-inspired design.

## Repository pinned

| Field | Value |
| --- | --- |
| Local clone | `/tmp/headroom-validation` |
| Canonical remote | `https://github.com/headroomlabs-ai/headroom` |
| Branch | `main` |
| Commit | `90734b691a50669eaaae7c8739243e7bfc313326` |
| License files | `LICENSE`, `NOTICE` |
| Package license | `Apache-2.0` in `pyproject.toml` |

Root tree highlights checked: `headroom/`, `sdk/typescript/`, `crates/`, `agent-evals/`, `benchmarks/`, `e2e/`, `tests/`, `docs/`, `wiki/`, `Makefile`, `pyproject.toml`, `Cargo.toml`, `Cargo.lock`, `Dockerfile`, `docker-compose.yml`, `LICENSE`, and `NOTICE`.

## Findings confirmed from local source

1. Headroom is a hybrid monorepo: Python runtime under `headroom/`, TypeScript SDK under `sdk/typescript/`, Rust/native code under `crates/`, and separate benchmark/eval surfaces under `benchmarks/`, `agent-evals/`, `headroom/evals/`, `tests/`, and `e2e/`.
2. The Python package is `headroom-ai` version `0.27.0`, requires Python `>=3.10`, and exposes the CLI entrypoint `headroom = "headroom.cli:main"` in `pyproject.toml`.
3. The TypeScript SDK is a separate package under `sdk/typescript/`, also version `0.27.0`, with scripts `build`, `test`, `test:watch`, and `typecheck`.
4. There is no root `package.json`; JS/TS package commands are scoped to `sdk/typescript/`.
5. The default MCP proxy URL is `http://127.0.0.1:8787`.
6. Default MCP tools are `headroom_compress`, `headroom_retrieve`, and `headroom_stats`; `headroom_read` exists but is gated by `HEADROOM_MCP_READ`.
7. CCR default store TTL is `1800` seconds via `DEFAULT_CCR_TTL_SECONDS`; MCP direct compression uses `MCP_SESSION_TTL = 3600`.
8. The global CCR backend defaults to SQLite at `~/.headroom/ccr_store.db` unless `HEADROOM_CCR_BACKEND=memory` or another backend is configured.
9. Stored originals are persisted as JSON containing `original_content` unless an in-memory backend is selected; redaction is applied to retrieval log previews, not to the stored original payload.
10. Proxy mode exposes provider-compatible routes for Anthropic, OpenAI, Gemini, Vertex, Bedrock, and passthrough paths, plus local admin/debug/stats/CCR endpoints.

## Findings corrected from earlier reports

The earlier deep report said the full SHA was unresolved because the worker could not clone or download the repo. That is now resolved: the inspected commit is `90734b691a50669eaaae7c8739243e7bfc313326`.

The earlier report also described a possible discrepancy between MCP one-hour session storage and CCR's 30-minute default. Source inspection shows both are true in different paths: `headroom/ccr/mcp_server.py` uses `MCP_SESSION_TTL = 3600` for MCP direct compression, while `headroom/cache/compression_store.py` sets `DEFAULT_CCR_TTL_SECONDS = 1800` for the shared CCR store unless overridden by `HEADROOM_CCR_TTL_SECONDS`.

## Package and command map

| Surface | Source-backed commands or scripts |
| --- | --- |
| Root Makefile | `test`, `test-parity`, `bench`, `build-proxy`, `build-wheel`, `verify-rust-core`, `fmt`, `fmt-check`, `clean`, `ci-precheck`, `ci-precheck-rust`, `ci-precheck-python`, `ci-precheck-commitlint`, `install-git-hooks`, `build-e2e-wrap`, `run-e2e-wrap` |
| Python package | CLI entrypoint `headroom = "headroom.cli:main"` |
| Agent evals | `make install`, `make lint`, `make fmt`, `make typecheck`, `make test`, `make test-live`, `make gate` under `agent-evals/` |
| TypeScript SDK | `npm run build`, `npm test`, `npm run test:watch`, `npm run typecheck` under `sdk/typescript/` |

## MCP source validation

`headroom/ccr/mcp_server.py` defines these MCP tool names:

| Tool | Source behavior |
| --- | --- |
| `headroom_compress` | Requires `content`; stores original content and returns compressed text plus a retrieval hash. |
| `headroom_retrieve` | Requires `hash`; optional `query` filters retrieval results. |
| `headroom_stats` | No required inputs; reports session compression/retrieval stats. |
| `headroom_read` | Optional file-read caching tool; registered only when `HEADROOM_MCP_READ` is enabled. |

The MCP server aggregates shared session stats in `HEADROOM_WORKSPACE_DIR`-backed files and can fall back to the local proxy at `HEADROOM_PROXY_URL` or `http://127.0.0.1:8787`.

## CCR/cache/source validation

`headroom/cache/compression_store.py` implements the core reversible cache. `CompressionEntry` stores `original_content`, `compressed_content`, token counts, item counts, tool metadata, timestamps, TTL, retrieval count, and recent search queries. Default hash keys are `sha256(original)[:24]`; callers can pass an explicit hex hash when another component emitted the marker hash.

Retrieval failure is explicit: missing or expired entries return miss status, and proxy routes surface `404` with an operator-facing TTL/miss detail. Expired entries are deleted on retrieve/status checks when `clean_expired=True`. The store also has `clear()`, but comments describe it mainly as a testing helper; the proxy exposes `/cache/clear` as a loopback-only response-cache clear, not a broad remote deletion UI for all user state.

SQLite is the default global backend. `headroom/cache/backends/sqlite.py` stores entries in `~/.headroom/ccr_store.db` by default, uses WAL mode, purges expired rows on open and opportunistically on writes, and chmods the database, `-wal`, and `-shm` files to `0600` when possible.

## Proxy/source validation

`headroom/proxy/server.py` builds a FastAPI proxy around `HeadroomProxy`. Public health endpoints include `/livez`, `/readyz`, and `/health`; loopback-gated endpoints include debug/admin/cache/CCR retrieval routes such as `/admin/upstream`, `/debug/tasks`, `/debug/ws-sessions`, `/admin/runtime-env`, `/cache/clear`, `/v1/retrieve`, `/v1/retrieve/stats`, `/v1/retrieve/{hash_key}`, `/v1/retrieve/tool_call`, and `/v1/compress`.

`headroom/providers/proxy_routes.py` registers provider-compatible paths including `/v1/messages`, `/v1/chat/completions`, `/v1/responses`, `/v1/batches`, Gemini `/v1beta/...`, Vertex publisher paths, OpenAI models/embeddings/moderations/images/audio paths, and a catch-all passthrough.

Streaming and retry behavior is not a thin pass-through. Source includes SSE parsing, streaming response handling, usage accounting, backoff helpers, and failure policy. The notable Datacore lesson is not to copy the route breadth; it is to copy the explicit route ownership, local-only admin gates, provider-specific adapters, and fail-loud behavior when compression would otherwise silently forward unsafe oversized content.

## Benchmark and eval source validation

`agent-evals/README.md` describes a three-arm A/B design:

| Arm | Purpose |
| --- | --- |
| `A0_DIRECT` | Native provider API with no proxy |
| `A1_PASSTHROUGH` | Proxy hop with `--no-optimize` |
| `B_HEADROOM` | Headroom compression path |

The intended headline comparison is `B_HEADROOM` versus `A1_PASSTHROUGH`, with paired multi-run non-inferiority experiments. The source states Phase 1 targets Aider Polyglot and Phase 2 targets SWE-bench Verified via OpenHands. This is directionally strong, but this validation did not find completed Datacore-relevant proof that exact line numbers, identifiers, stack traces, config values, failing test output, and patch quality are preserved under compression across real coding-agent loops.

## Privacy and local-storage validation

Headroom has a clear filesystem contract in `headroom/paths.py`: `HEADROOM_CONFIG_DIR` is read-mostly config, and `HEADROOM_WORKSPACE_DIR` is read-write state defaulting to `~/.headroom`. Runtime state includes caches, telemetry outputs, logs, savings history, memory databases, and session stats.

Privacy positives:

1. CCR defaults to local storage, not a third-party compression API.
2. SQLite files are chmodded to `0600` when possible.
3. Expired CCR rows are purged on SQLite open and opportunistically on writes.
4. Retrieval log previews redact common secret-like values.
5. Many admin/debug/CCR endpoints are loopback-only.

Privacy risks for Datacore:

1. Original compressed payloads are stored locally in plaintext.
2. Redaction protects log previews, not the cache database itself.
3. Retrieval quality depends on the model or wrapper asking for the right hash/query at the right time.
4. A shared workspace directory can still create cross-project bleed unless project scoping is explicit and tested.
5. User-facing deletion/export semantics need product design; source-level `clear()` and TTL purge are not enough for Datacore memory governance.

## Datacore implications

### Confirmed lessons

Borrow these patterns:

1. Keep adapter surfaces separate from core logic: SDK, proxy, MCP, wrappers, cache, evals, and docs each have visible ownership.
2. Make token/cost accounting operator-visible rather than hidden.
3. Prefer a tiny MCP tool surface for context optimization, with clear schemas and explicit retrieval semantics.
4. Define a filesystem contract in one module and route all runtime state through it.
5. Treat evals as product infrastructure, with passthrough and optimized arms separated.

### Changed lessons

Do not describe Headroom-style reversibility as a correctness guarantee. It is a local-original cache plus retrieval mechanism. For Datacore, any future compression or context-shrinking layer must preserve or audibly retrieve exact evidence before decisions that affect lifecycle, review, task completion, or Gateway-governed egress.

### Remaining risks

1. Exact-detail coding-agent coverage remains unproven for Datacore's lifecycle/evidence needs.
2. Plaintext local original-cache storage may conflict with Datacore memory, audit, retention, and tenant-scope expectations.
3. Proxy breadth is useful as a comparator but too broad to copy into Datacore's VS Code front door.
4. Compression failure policy has many provider-specific exceptions; Datacore would need a smaller governed policy surface.

## Recommended Datacore follow-up

1. Use Headroom only as research evidence for the VS Code/front-door roadmap unless promoted through `plan.md` or an ADR.
2. If Datacore later evaluates compression, build a Datacore-specific eval set around exact line numbers, identifiers, stack traces, config values, failing tests, patch hunks, task evidence, and reviewer handoff notes.
3. Keep any future front-door context optimization behind Runtime/Gateway governance; do not bypass Datacore's system-of-record or model-egress boundaries.
4. Add explicit deletion, TTL, workspace scoping, and audit semantics before storing full originals for retrieval.

## Sources checked

- `/tmp/headroom-validation/pyproject.toml`
- `/tmp/headroom-validation/Makefile`
- `/tmp/headroom-validation/sdk/typescript/package.json`
- `/tmp/headroom-validation/headroom/paths.py`
- `/tmp/headroom-validation/headroom/ccr/mcp_server.py`
- `/tmp/headroom-validation/headroom/cache/compression_store.py`
- `/tmp/headroom-validation/headroom/cache/backends/sqlite.py`
- `/tmp/headroom-validation/headroom/proxy/server.py`
- `/tmp/headroom-validation/headroom/providers/proxy_routes.py`
- `/tmp/headroom-validation/headroom/proxy/handlers/anthropic.py`
- `/tmp/headroom-validation/headroom/proxy/handlers/openai.py`
- `/tmp/headroom-validation/headroom/proxy/handlers/streaming.py`
- `/tmp/headroom-validation/headroom/proxy/helpers.py`
- `/tmp/headroom-validation/agent-evals/README.md`
- `/tmp/headroom-validation/agent-evals/Makefile`

## Open questions

1. Which exact Headroom eval runs, if any, have been completed at the pinned commit for SWE-bench Verified or Aider Polyglot?
2. Are there source-backed user commands for purging all CCR originals and telemetry state outside test/helper paths?
3. How should Datacore represent compressed-original retrieval in audit/evidence vocabulary if this pattern is ever adopted?
