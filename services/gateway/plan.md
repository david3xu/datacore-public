# Datacore Gateway — Implementation Plan

## Problem

`datacore-gateway` existed only as a skeleton. The first real MVP slice
must prove the five Gateway responsibilities end-to-end without
prematurely locking in a customer-specific upstream or compatibility
facade.

## Slice 1 — Gateway core MVP

### Scope

1. one normalized HTTP ingress: `POST /v1/requests`
2. Runtime-backed auth resolution through `GET /api/v1/auth/resolve`
3. bounded in-memory auth cache
4. file-backed provider/model allowlist policy
5. one upstream adapter seam with `mock` as the first landing adapter
6. audit writes for `gateway_request_recorded`,
   `gateway_policy_denied`, and `gateway_usage_recorded`
7. `/health` and `/ready`

### Acceptance

- a valid per-agent token is resolved through Runtime before policy or
  provider execution
- a legacy shared Runtime key is rejected at Gateway ingress
- denied requests emit `gateway_request_recorded` and
  `gateway_policy_denied`
- allowed requests emit `gateway_request_recorded` and
  `gateway_usage_recorded`
- Runtime audit failures surface visibly through bounded retry and a
  non-success HTTP response

## Slice 2 — Gateway supportability

This repo now carries the first supportability slice in addition to
Slice 1:

1. operator runbook and compose quickstart
2. first real provider adapter: `openai-compatible`
3. Runtime + Gateway compatibility manifest
4. Runtime + Gateway proof workflow

The Runtime + Gateway compatibility row is **`supported`** at externally
tagged Runtime **`v0.1.14`** (2026-05-31, `DCP-MIG15`). In-tree Runtime
release head is **`0.1.65`**; rows are not auto-promoted to the release
head. The compatibility workflow must prove declared tuples from a
`runtime_image`; source-built Runtime checkouts remain valid for explicit
pre-release rows only.

## Deferred beyond current slices

- compatibility facades for client-specific protocols
- additional provider adapters beyond `openai-compatible`
- local spool/queue for audit durability
- redaction, rate-limit, and budget policy classes
- full-platform promotion in `compatibility/full-platform.json` (still
  **`unsupported`**; waits on Coordinator soak / `DCP-PL4-6`)
- worker-session continuity; Gateway is not part of the first
  `DCP-AI7`…`DCP-AI12` bundle beyond passive lifecycle context carriage

## Control inputs

- platform plan:
  `../../plan.md`
- binding design:
  `../../docs/architecture/component-interaction-model.md`,
  `../../docs/decisions/0010-platform-deploy-topology-and-component-discovery.md`,
  `../../docs/decisions/0011-independent-component-versioning-and-platform-compatibility-matrix.md`,
  `../../docs/decisions/0013-gateway-client-entry-posture.md`
- Gateway ADR 0001:
  `docs/decisions/0001-gateway-mvp-alignment.md`
- Gateway ADR 0002:
  `docs/decisions/0002-first-real-provider-adapter.md`
