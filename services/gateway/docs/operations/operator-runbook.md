# Datacore Gateway Operator Runbook

This runbook covers the shipped Gateway MVP plus the first
supportability slice:

- Runtime-backed caller identity resolution
- per-agent provider/model allowlist enforcement
- Runtime audit writes for request, denial, and usage evidence
- one real upstream adapter: `openai-compatible`
- local compose quickstart and compatibility proof

## Prerequisites

- Datacore Runtime reachable over HTTP or HTTPS
- a Gateway Runtime token created in Runtime with scopes:
  - `events:write`
  - `forward_identity`
- one or more caller tokens created in Runtime; Gateway rejects the
  legacy shared key
- Bun available on the Gateway host for local execution
- a readable JSON policy file

## Install

```bash
bun install
```

## Required environment

```bash
export DATACORE_RUNTIME_URL=http://127.0.0.1:43123
export DATACORE_RUNTIME_BEARER_TOKEN=dc_...
export DATACORE_GATEWAY_AGENT_ID=<operator-selected-gateway-agent-id>
export DATACORE_GATEWAY_POLICY_PATH=/opt/datacore-gateway/policy.json
export DATACORE_GATEWAY_PROVIDER_ADAPTER=openai-compatible
export DATACORE_GATEWAY_PROVIDER_API_KEY=provider-token
export DATACORE_GATEWAY_PROVIDER_BASE_URL=http://127.0.0.1:43111
export DATACORE_HTTP_PORT=4210
```

Optional tuning:

```bash
export DATACORE_GATEWAY_PROVIDER_REQUEST_PATH=/v1/chat/completions
export DATACORE_GATEWAY_PROVIDER_TIMEOUT_MS=30000
export DATACORE_GATEWAY_AUTH_CACHE_TTL_SECONDS=30
export DATACORE_GATEWAY_AUTH_CACHE_MAX_ENTRIES=256
export DATACORE_GATEWAY_AUDIT_RETRY_ATTEMPTS=3
export DATACORE_GATEWAY_AUDIT_RETRY_DELAY_MS=200
export DATACORE_RUNTIME_CA_CERT_PATH=/etc/datacore/runtime-ca.pem
```

Discovery rules:

- Runtime location is always explicit via `DATACORE_RUNTIME_URL`
- provider location is always explicit via
  `DATACORE_GATEWAY_PROVIDER_BASE_URL`
- no localhost fallback is inferred
- no Docker service-name discovery is inferred outside the provided
  compose bundle
- if `DATACORE_RUNTIME_CA_CERT_PATH` is set, Runtime URL must use
  `https://` and the CA file must be readable and non-empty

## Policy file

`DATACORE_GATEWAY_POLICY_PATH` points to a JSON document with explicit
allow rules.

Example:

```json
{
  "rules": [
    {
      "rule_id": "allow-agent-alpha-openai-compatible",
      "agents": ["agent-alpha"],
      "providers": ["openai-compatible"],
      "models": ["gpt-4o-mini"]
    }
  ]
}
```

Field meaning:

- `rule_id`: stable audit identifier surfaced in
  `gateway_policy_denied`
- `agents`: effective Runtime agent IDs allowed by the rule
- `providers`: allowed Gateway provider names
- `models`: allowed model identifiers inside that provider

Default behavior is deny. If no rule matches, Gateway returns `403` and
records `gateway_policy_denied`.

## Start

```bash
bun run start
```

## Health and readiness

Gateway exposes two unauthenticated probe endpoints:

- `GET /health` — process liveness
- `GET /ready` — readiness gate

Readiness is `200` only when both checks pass:

1. Gateway can authenticate its own Runtime bearer token and confirm the
   expected scopes
2. the policy file loaded successfully at startup

If Runtime is unreachable or the Gateway token no longer resolves to the
configured agent identity, `/ready` returns `503` with detail.

## Request path

Gateway exposes one normalized ingress:

```bash
curl -fsS -X POST "http://127.0.0.1:${DATACORE_HTTP_PORT}/v1/requests" \
  -H "Authorization: Bearer ${CALLER_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{
    "input": "Summarize the audit trail.",
    "model": "gpt-4o-mini",
    "project": "customer-a",
    "provider": "openai-compatible",
    "request_id": "req-123"
  }'
```

Gateway will:

1. resolve the caller against Runtime
2. reject `legacy_shared` callers
3. record `gateway_request_recorded`
4. enforce the allowlist
5. call the configured provider adapter
6. record `gateway_usage_recorded`

If policy denies the request, Gateway returns `403` and records
`gateway_policy_denied`.

## Observe Gateway audit evidence

Read Runtime events directly:

```bash
curl -fsS "$DATACORE_RUNTIME_URL/api/v1/events?project=customer-a&limit=20" \
  -H "Authorization: Bearer ${DATACORE_RUNTIME_BEARER_TOKEN}"
```

Useful event types:

- `gateway_request_recorded`
- `gateway_policy_denied`
- `gateway_usage_recorded`

Reconstruction rule:

- allowed request =
  `gateway_request_recorded` + `gateway_usage_recorded`
- denied request =
  `gateway_request_recorded` + `gateway_policy_denied`

## Rotate the Gateway Runtime bearer token

1. Create a replacement Runtime agent token for `datacore-gateway` with
   `events:write,forward_identity`
2. Update `DATACORE_RUNTIME_BEARER_TOKEN`
3. Restart Gateway
4. Confirm `/ready` is healthy again and new Runtime events show the
   expected `context.authenticated_agent_id`

Gateway does not support live token reload without restart.
