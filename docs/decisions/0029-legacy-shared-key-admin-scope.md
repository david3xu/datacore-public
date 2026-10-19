# ADR 0029 — Remove Admin Scope from the Legacy Shared Key

- **Status**: Accepted
- **Date**: 2026-10-04
- **Supersedes**: ADR 0008, only for the legacy shared-key `admin` grant

## Context

ADR 0008 introduced per-agent Runtime credentials while retaining
`DATACORE_HTTP_API_KEY` as a transition credential. Its original `admin` scope
made migration possible, but also gave every holder deployment-wide access to
agent minting and revocation. The platform now has a separate operator admin
token, and hosted Coordinator and Gateway instances use their own Runtime
agent tokens. The Local Edition and compose bootstrap scripts mint local
identities through the Runtime CLI against the local database; they do not
need admin authorization on an HTTP request.

Two operator tools also used the shared credential as a bearer token. Their
Runtime access is read-only and can use a per-agent token with `events:read`.

## Decision

The legacy shared key continues to authenticate as `legacy-shared` and keeps
its existing data, task, and facts scopes. It no longer carries `admin` or
`forward_identity`. Admin-only HTTP actions, including agent minting and
revocation, require a per-agent token explicitly granted `admin`.

Operator scripts must use their `--token` / `--runtime-token` option or
`DATACORE_RUNTIME_BEARER_TOKEN`, with only the scopes they need. Runtime
configuration still requires `DATACORE_HTTP_API_KEY`; removing the key and
its transitional authentication behavior is a later migration step.

This ADR governs source behavior only. Production rollout and any hosted
credential changes remain an operator-controlled deployment step.

## Consequences

- Compromise of the legacy key no longer permits minting or revoking agent
  identities through HTTP.
- Existing non-admin Runtime calls using the legacy key continue to work until
  the key is removed in a later step.
- Operators who used the legacy key for admin HTTP routes must switch to an
  admin-scoped per-agent token. Local bootstrap remains available through the
  Runtime CLI inside the deployment.
- Per-agent admin tokens have their existing expiry behavior and can be
  revoked through the admin-only HTTP route.
- The legacy credential remains broad, shared, and non-expiring for its
  remaining scopes; this ADR does not complete its retirement.

## Alternatives considered

1. **Remove the legacy key immediately.** Rejected because Runtime config,
   existing non-admin clients, customer env files, and rotation tooling still
   depend on it; complete retirement is a later step.
2. **Leave `admin` enabled until full key removal.** Rejected because the
   operator admin token and per-service tokens already provide the narrower
   route, while the shared key has a larger blast radius.
3. **Add a separate bootstrap scope.** Rejected for this step because local
   bootstrap creates identities through a local CLI process and does not need
   an HTTP bootstrap privilege.

## References

- [ADR 0008 — Per-Agent Identity and Platform Authentication](0008-per-agent-identity-and-platform-auth.md)
- [Private record excluded](../public-source-scope.md)
- [Runtime auth implementation](../../services/runtime/src/platform/identity/auth.ts)

## Review triggers

Revisit this decision if a supported bootstrap flow needs remote agent
minting before an operator admin token can be provisioned, or when the
transitional shared key is removed entirely.
