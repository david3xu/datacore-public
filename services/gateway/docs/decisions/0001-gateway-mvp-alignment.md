# ADR 0001 — Gateway MVP alignment

- Status: Accepted
- Date: 2026-04-26

## Context

Gateway could not begin honestly until Runtime exposed a token
resolution surface and the repo itself pinned the first MVP choices
named by the platform plan.

## Decision

Gateway MVP starts with these choices:

1. **Ingress**: one normalized HTTP API only — `POST /v1/requests`
2. **Auth**: Runtime-backed per-agent token resolution through
   `GET /api/v1/auth/resolve`, plus a bounded in-memory cache
3. **Policy**: file-backed per-agent provider/model allowlist with
   explicit default-deny behavior
4. **Provider adapter**: one adapter, `mock`, to land the Gateway core
   without prematurely binding the repo to a customer-facing vendor
5. **Audit**: emit `gateway_request_recorded`,
   `gateway_policy_denied`, and `gateway_usage_recorded`
6. **Audit durability**: bounded retry with visible degraded mode; no
   local spool/queue in this slice

## Consequences

- Gateway can now implement the full request path without sharing
  Runtime secret material.
- Runtime remains the audit source of truth.
- The first compatibility facade and first real provider adapter remain
  open, demand-driven follow-ups rather than speculative defaults.
