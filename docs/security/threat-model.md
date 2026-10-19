# Datacore Threat Model

Last updated: 2026-06-13

## Purpose

This document is the **P3-1 security foundation** for Datacore. It names
trust boundaries, representative threats at each boundary, mitigations that
exist today or are planned in the P3 roadmap, and **residual risk** operators
should accept or track.

Scope:

- **Local Edition** sidecar stack (cost middleware, host-worker bridge,
  orchestrator, lean worker path)
- **Platform services** (Runtime, Coordinator, Gateway) as Runtime clients
- **Front-door tools** (Claude Desktop, Claude Code, MCP-connected CLIs)

It does not replace ADRs, `plan.md`, or per-service security runbooks. When
this doc disagrees with `plan.md` or an accepted ADR, treat those as
authoritative and update this file.

Related:

- `docs/architecture/component-interaction-model.md` — outer interaction diagram
- `docs/archive/product/product-readiness-roadmap-2026-06-09.md` §P3 — backlog
- `plan.md` §Active Wave-4 security foundation bundle

## Assumptions

| Assumption | Rationale |
| --- | --- |
| **Single-operator laptop** | Local Edition targets one trusted human on one machine. Multi-tenant SaaS hardening is out of scope until explicitly promoted. |
| **Loopback-first networking** | Sidecars bind `127.0.0.1` by default; exposure to LAN/WAN is operator misconfiguration unless documented otherwise. |
| **Runtime is system of record** | Memory, tasks, audit, and search truth live in Runtime; other services are clients. |
| **Provider keys are high value** | Azure OpenAI / LiteLLM master keys grant spend and data egress; treat as tier-0 secrets. |

## Trust boundaries

```mermaid
flowchart TB
    subgraph B0["B0 — Human operator"]
        Op[Operator shell / browser]
    end

    subgraph B1["B1 — Front-door AI tools"]
        FD[Claude Desktop / Claude Code / MCP CLIs]
    end

    subgraph B2["B2 — Datacore Runtime"]
        RT[Runtime HTTP + MCP]
        DB[(Postgres / SQLite)]
    end

    subgraph B3["B3 — Coordination plane"]
        CO[Coordinator]
        BR[Host-worker bridge]
        OR[Orchestrator]
    end

    subgraph B4["B4 — Egress plane"]
        GW[Gateway]
        MW[Cost middleware]
        LLM[LiteLLM / upstream]
    end

    subgraph B5["B5 — Worker processes"]
        WK[Codex / Copilot / lean worker CLIs]
    end

    subgraph B6["B6 — External providers"]
        AZ[Azure OpenAI / Anthropic / etc.]
    end

    subgraph B7["B7 — Local filesystem"]
        FS["$DATACORE_HOME — JSONL, logs, handoff, tokens"]
    end

    Op -->|admin HTTP, compose, scripts| RT
    Op -->|admin| CO
    Op -->|admin| GW
    FD -->|MCP / bearer| RT
    CO -->|Runtime client contract| RT
    GW -->|governance events| RT
    CO -->|wake / dispatch| WK
    WK -->|provider calls| GW
    WK -->|provider calls| MW
    MW --> LLM
    GW --> AZ
    LLM --> AZ
    BR --> WK
    OR --> FS
    MW --> FS
    RT --> DB
    RT --> FS
    WK -->|events / closure| RT
```

### Boundary summary

| ID | Boundary | Crosses with | Data at risk |
| --- | --- | --- | --- |
| **B0↔B1** | Human ↔ front-door tool | Desktop UI, local config | Prompts, repo access, MCP tool args |
| **B1↔B2** | Front-door ↔ Runtime | MCP stdio/HTTP, bearer tokens | Full memory graph, tasks, audit |
| **B2↔B3** | Runtime ↔ Coordinator/bridge | Published HTTP contracts | Runnable work, lease claims, dispatch metadata |
| **B3↔B5** | Coordinator/bridge ↔ workers | Wake scripts, env injection | Task payloads, handoff files, session IDs |
| **B5↔B4** | Workers ↔ Gateway/middleware | HTTP to loopback proxy | Model prompts, API keys in headers |
| **B4↔B6** | Egress ↔ cloud providers | TLS to Azure/etc. | Customer content, billing identity |
| **B2,B3,B4↔B7** | Services ↔ local disk | JSONL, logs, state files | Cost records, secrets on disk, handoff scratch |

## Threat catalog

For each boundary: **threat**, **impact**, **mitigations (current / planned)**, **residual risk**.

### B1↔B2 — Front-door ↔ Runtime

| Threat | Impact | Mitigations | Residual risk |
| --- | --- | --- | --- |
| **T1.1 Stolen MCP bearer token** | Attacker on same host reads `generated/client-tokens.env` and impersonates an agent against Runtime. | Tokens are file-permission scoped; install-stamped agent IDs; manual re-mint only (P3-7). | Any process running as the same UID can read env files. **Accepted for single-user laptop**; re-mint after compromise. |
| **T1.2 Over-privileged MCP tool** | Malicious or buggy tool exfiltrates memory or mutates tasks. | Runtime tool surface is curated; audit events in Bronze. | Tool breadth still equals operator trust in the AI vendor + MCP config. |
| **T1.3 Prompt injection → tool abuse** | Model tricks tool into destructive `log_event` / task updates. | Human review for high-impact ops; task lifecycle vocabulary. | Injection remains an industry-wide gap; not fully eliminable. |

### B2↔B3 — Runtime ↔ coordination

| Threat | Impact | Mitigations | Residual risk |
| --- | --- | --- | --- |
| **T2.1 Rogue Coordinator instance** | Second Coordinator claims work, double-dispatches, or poisons lease state. | Coordinator is a Runtime client with lease semantics; single supported tuple in compatibility matrix. | No cryptographic peer attestation between Coordinator and Runtime today. |
| **T2.2 Bridge impersonation** | Fake bridge accepts wake requests or forges worker outcomes. | Bridge talks to Runtime with operator-configured base URL + timeouts; structured logging (P2-2). | Loopback HTTP without mTLS; trust same-host processes. |

### B3↔B5 — Dispatch ↔ workers

| Threat | Impact | Mitigations | Residual risk |
| --- | --- | --- | --- |
| **T3.1 Handoff file tampering** | Attacker edits handoff JSON between workers; wrong context on pickup. | Handoff under `$DATACORE_HOME`; backup manifest (P2-4); search-before-pickup convention. | No HMAC on handoff files yet; integrity relies on OS user boundary. |
| **T3.2 Env injection via executor profile** | Compromised executor JSON runs arbitrary shell with operator env. | Executor profiles are operator-owned config; fail-loud required env (W2-3). | Misconfigured profile is equivalent to `curl \| bash`. |

### B5↔B4 — Workers ↔ egress

| Threat | Impact | Mitigations | Residual risk |
| --- | --- | --- | --- |
| **T4.1 API key leakage via logs** | LiteLLM/Azure key appears in middleware JSONL, stderr, or error pages. | Structured logging (P2-2); secrets hygiene audit + log redaction (P3-2). | Third-party CLIs may log headers outside Datacore sinks; see secrets-hygiene audit R1. |
| **T4.2 Unauthenticated middleware** | Any local process hits `127.0.0.1:44100` and spends operator quota. | Middleware expects bearer key; concurrency cap returns 503 (P2-7). | Loopback is intentionally weak auth; other UIDs on shared machines are in scope. |
| **T4.3 Pricing table tampering** | Edited `pricing-per-model.json` skews cost attribution or bypasses limits. | Planned HMAC + startup refusal (P3-5). | Until P3-5 ships, file integrity is OS permissions only. |

### B4↔B6 — Egress ↔ cloud

| Threat | Impact | Mitigations | Residual risk |
| --- | --- | --- | --- |
| **T5.1 Gateway policy bypass** | Worker calls Azure directly, skipping governance. | Gateway path for governed CLIs; allowlist policy in Gateway. | Determined operator can still point a CLI at raw endpoints. |
| **T5.2 Key rotation outage** | Rotating Azure key drops in-flight requests. | `rotate-provider-keys.sh` + `docs/operations/local-edition-key-rotation.md` (P3-3). | Brief blip during litellm/middleware restart; use Azure dual-key overlap to avoid provider rejection. |

### B2,B3,B4↔B7 — Persistence

| Threat | Impact | Mitigations | Residual risk |
| --- | --- | --- | --- |
| **T6.1 Backup tarball theft** | Offline copy contains DB dump, JSONL, tokens. | Operator encrypts backups at rest; manifest verification on restore (P2-4). | Backup security is operator procedure, not enforced in product. |
| **T6.2 Cross-project cost bleed** | Operator queries see another project's spend. | Planned `project_id` scoping (P3-6). | Until P3-6, JSONL is flat per install. |
| **T6.3 Log injection** | Malicious component writes fake JSON log lines. | Component field in structured log (P2-2); central tail is read-only aggregate. | Forged lines possible if process can write log dir. |

### B0 — Operator / supply chain

| Threat | Impact | Mitigations | Residual risk |
| --- | --- | --- | --- |
| **T7.1 Compromised install script** | `curl \| bash` from unverified source runs attacker code. | Repo-signed releases; `install-datacore-local` from known path; product-health gates. | Operator must verify git remote and commit. |
| **T7.2 Stale dependency** | Transitive npm/bun vuln in sidecar stack. | Workspace lockfile; CI checks. | Zero-day response depends on release cadence. |

## Mitigation map (Wave 3 closed, Wave 4 open)

| Control | Status | Roadmap |
| --- | --- | --- |
| Health endpoints for liveness | **Shipped** (P2-1) | — |
| Structured component logging | **Shipped** (P2-2) | Feeds P3-2 audit |
| Log aggregation under `$DATACORE_HOME/logs/` | **Shipped** (P2-3) | — |
| Backup/restore with manifest | **Shipped** (P2-4) | — |
| Chaos kill-scenario documentation | **Shipped** (P2-5) | Informs residual risk |
| JSONL `schema_version` | **Shipped** (P2-6) | — |
| Concurrency + session LRU limits | **Shipped** (P2-7) | Abuse containment |
| `--upgrade` state preservation | **Shipped** (P2-8) | — |
| This threat model | **Shipped** (P3-1) | — |
| Secrets hygiene audit | **Shipped** (P3-2) | `docs/security/secrets-hygiene-audit-2026-06-13.md` |
| Key rotation runbook + test | **Shipped** (P3-3) | `docs/operations/local-edition-key-rotation.md` |
| `audit-events.jsonl` | Planned | P3-4 |
| HMAC pricing table | Planned | P3-5 |
| `project_id` scoping | Planned | P3-6 |
| Manual client-token re-mint | Planned | P3-7 |

## Residual risk register

Items we **accept for Local Edition v1** until a future ADR promotes stricter posture:

1. **Loopback trust model** — Any same-UID process can call middleware and read `$DATACORE_HOME`.
2. **No mTLS between internal services** — Runtime, Coordinator, Gateway trust network locality + bearer tokens.
3. **Handoff integrity** — Scratchpad files are not signed; OS user boundary is the control.
4. **Front-door prompt injection** — Mitigated by workflow discipline, not cryptographic controls.
5. **Single-tenant cost JSONL** — Cross-project isolation waits for P3-6.

## Review cadence

- Update this file when a P3 item ships or when a new outer boundary is added (e.g. remote Runtime).
- Re-run secrets hygiene (P3-2) after any change to logging, JSONL writers, or error serializers.
- After chaos tests (P2-5) add rows if kill scenarios expose new loss classes.
