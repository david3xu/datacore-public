# v1 Scope

## The rule

Ship the minimum product spine plus the three flagship capabilities.
Defer everything else.

## What ships in v1.0

Three flagship customer capabilities:

1. **Shared memory** (`src/features/memory/`) — append-only events,
   search, audit trail, and the v1 event vocabulary including
   `note`, `conversation`, `session_briefing`, `decision`, `lesson`,
   `question`, and `answer`
2. **Warm-start context** (`src/features/context/`) — context assembly
   for a fresh agent session
3. **Task coordination** (`src/features/tasks/`) — open, update, hand
   off, close shared tasks

Supporting feature modules also ship where those three capabilities
need their own service boundary:

- **Derived facts** (`src/features/facts/`) — projected decision/lesson
  facts and projection rebuild
- **Question inbox** (`src/features/questions/`) — read-model over the
  shared `question` / `answer` event vocabulary for internal/team
  coordination compatibility

One install path:

- Docker Compose with a Postgres backend

One distribution posture:

- MIT-licensed self-hosted software

One integration surface:

- MCP over Streamable HTTP at `/mcp`
- HTTP/REST at `/api/v1` as the supporting surface

Both on one port (`DATACORE_HTTP_PORT`, default `43123`).

## Release bar

The customer-visible release bar lives in `SETUP.md` §6. A v1.0 is
shippable when a customer can check off all six items in their own
environment without vendor engineering help.

For internal dogfooding compatibility, the runtime now also ships the
MCP `get_questions` inbox over the same append-only event log. The
legacy `deep_search` surface is still deferred; read cutover remains
gated on an explicit later decision rather than implied by DF2.

## What is deferred

**Deferred to v1.1+**:

- SQLite storage adapter (single-machine embedded eval)
- Azure Cosmos DB storage adapter
- Azure AI Search search adapter
- Single-file binary distribution (`bun build --compile`)
- Private-tier Azure deployment kit (`deploy/azure/`)
- Licensed sub-processor list changes (none expected, but formal review)

**Deferred to Phase 2 (post design partners)**:

- Plugin architecture
- General workflow orchestration
- LLM provider routing layer
- Multi-tenant hosted SaaS
- Marketplace integrations
- Framework kernel extraction (`agentcore`-style split)

## Scope authority

This file is the authoritative v1 shipping scope for `datacore-runtime`.
It sits alongside:

- `SETUP.md` §6 — the customer-facing release bar (six capabilities
  that must work in a customer environment)
- `docs/product/vision.md` — what Datacore is and is not
- `docs/decisions/` — the decision log that governs changes to this scope

A broader launch-shape analysis informs this subset as internal design
record. When internal and shipped scope disagree, this file is updated
to match what actually ships — it is the shipping source of truth for
this repo.
