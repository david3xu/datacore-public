# Observability — `/health`, `/ready`, `/metrics`, and the JSON log

This document describes how to monitor a running Datacore Runtime
install. It is written for the operator who runs the container; it does
not assume familiarity with the codebase.

> Status: written for the current runtime series. The three HTTP surfaces
> below are stable; the log-line shape is stable but the field set may
> grow (additively).

---

## The three surfaces, and which one to use when

Datacore exposes three observability endpoints. They overlap on
purpose — different consumers prefer different formats — and they are
all unauthenticated so a healthcheck or scrape job can reach them
without a credential.

| Endpoint | Format | Use when |
| --- | --- | --- |
| `GET /health` | JSON, ~3 fields | A binary "is the process alive" probe (Docker `HEALTHCHECK`, Kubernetes `livenessProbe`). |
| `GET /ready` | JSON, ~9 fields | A "is it ready to serve traffic" probe (Kubernetes `readinessProbe`); pair with a JSON consumer. |
| `GET /metrics` | Prometheus text exposition | Continuous scrape into a metrics backend (Prometheus, Grafana, VictoriaMetrics, etc.). |

All three answer the same underlying questions; pick by what your
tooling speaks.

### `/health` — alive

```json
{ "service": "datacore", "status": "ok", "version": "<runtime-version>" }
```

`/health` returns 200 if the runtime process is answering HTTP. It
does **not** check storage or search. A `/health` 200 with `/ready`
503 is normal during startup, during a Postgres restart, or while the
search index rebuilds. Use `/health` for liveness, never for
readiness.

### `/ready` — ready

```json
{
  "status": "ok",
  "storage": "ok",
  "search": "ok",
  "service": "datacore",
  "version": "<runtime-version>",
  "uptime_seconds": 1834,
  "schema_version": 1,
  "event_count": 412,
  "projected_fact_count": 87
}
```

Returns 200 if both `storage` and `search` are `ok`; 503 if either is
`degraded`. The body is documented in `contracts/http/ready-status.json`
and is `additionalProperties: false` — clients can rely on the field
set being closed.

What each field tells you:

- `status` — derived: `ok` iff every adapter reports healthy.
- `storage` / `search` — per-adapter healthchecks; degraded means the
  adapter's probe failed (typically a connection error, a missing
  table, or a permission issue).
- `service` / `version` — identity of the running binary.
- `uptime_seconds` — process uptime; zero after a restart.
- `schema_version` — the storage schema version this binary expects.
- `event_count` — total rows in the `events` table. Cheap "is the
  database actually responsive on a real query, not just `SELECT 1`"
  signal.
- `projected_fact_count` — total rows in `projected_facts`. Read
  alongside `event_count`; a wide gap with no recent rebuild
  suggests `POST /api/v1/facts/rebuild` is overdue.

### `/metrics` — Prometheus text exposition

```
# HELP datacore_uptime_seconds Seconds since the runtime started.
# TYPE datacore_uptime_seconds gauge
datacore_uptime_seconds 1834
# HELP datacore_events_total Total events currently in the events table.
# TYPE datacore_events_total gauge
datacore_events_total 412
# HELP datacore_projected_facts_total Total rows currently in the projected_facts table.
# TYPE datacore_projected_facts_total gauge
datacore_projected_facts_total 87
# HELP datacore_storage_up 1 if the storage adapter healthcheck succeeded, 0 otherwise.
# TYPE datacore_storage_up gauge
datacore_storage_up 1
# HELP datacore_search_up 1 if the search adapter healthcheck succeeded, 0 otherwise.
# TYPE datacore_search_up gauge
datacore_search_up 1
```

Snapshot-style: every metric is a gauge queried at request time. There
are no in-memory counters in v1, no histograms, no labels. If you need
"requests per second" or "p99 latency", run those from the JSON logs
or your reverse proxy's access log — they are not in `/metrics` yet.

This is intentional. Adding a metrics library + counters is a follow-on
slice, gated on real operator demand. The current six gauges are the
values an operator actually needs to answer "is this running, is the
data still there, is the projection roughly current."

The repo carries an executable proof for this operator contract:

```bash
bun run observability-proof
```

It boots the shipped compose stack, verifies `/health`, `/ready`, and
`/metrics`, and checks that the emitted runtime logs keep the documented
JSON shape operators are told to rely on.

---

## JSON logs

Every operational log line is a single JSON object on stderr:

```json
{ "ts": "2026-04-25T07:42:01.512Z", "level": "info", "msg": "runtime_started", "port": 43123 }
```

Fields emitted on every line:

- `ts` — ISO-8601 timestamp.
- `level` — one of `debug`, `info`, `warn`, `error`.
- `msg` — short, stable, lowercase, snake_case event name. The set of
  `msg` values is small and meant to be stable across versions; do
  not parse the human text — match on `msg`.
- Caller-supplied fields — flat, one level deep, always strings or
  numbers.

The level threshold comes from `DATACORE_LOG_LEVEL` (default: `info`).
Setting it to `debug` produces detailed startup and per-request
diagnostics. Setting it to `warn` or `error` is appropriate for
high-volume production.

Log lines go to **stderr**. Stdout is reserved for any future protocol
the runtime might gain. A typical operator setup is:

```
docker logs datacore 2>&1 | jq -c 'select(.level == "warn" or .level == "error")'
```

---

## Recommended alerts

These are the alerts that have actionable responses; everything else
is decorative.

### Critical — page immediately

| Alert | Condition | Why it matters |
| --- | --- | --- |
| Process down | `datacore_uptime_seconds` missing or scrape fails for 2 minutes | The runtime is not responding at all. Customers cannot read, write, or warm-start. |
| Storage degraded | `datacore_storage_up == 0` for 1 minute | Append path is broken; new events are being rejected. The event log is the single source of truth — highest-severity alert. |

### Warning — investigate within the day

| Alert | Condition | Why it matters |
| --- | --- | --- |
| Search degraded | `datacore_search_up == 0` for 5 minutes | Reads still work; only `GET /api/v1/search` and warm-start ranking degrade. |
| Projection lag | `datacore_projected_facts_total` zero or stuck for 24h while `datacore_events_total` grows | Rebuild has not run. Run `POST /api/v1/facts/rebuild`. |
| Restart loop | `datacore_uptime_seconds` reset 3+ times in 1 hour | Process is crashing on startup. Pull logs immediately. |

### Informational — review weekly

| Alert | Condition | Why it matters |
| --- | --- | --- |
| Event count growth | `rate(datacore_events_total[1h])` outside historical band | Unusual write rate may be a customer pattern change or a runaway agent loop. |
| Disk pressure | Postgres data volume above 80% | Append-only event log means unbounded growth; truncation requires a customer decision. |

---

## When something goes wrong

Three diagnostic moves, in order:

1. **`curl /ready`** — body tells you which adapter is degraded.
2. **`docker logs datacore | jq 'select(.level==\"error\" or .level==\"warn\")' | tail -50`** — recent
   errors usually point at the cause; the `msg` field is stable, sort
   by it to see if the same error is repeating.
3. **`curl /metrics`** — frozen counters reveal stuck state. If
   `datacore_events_total` is 0 long after first write, the database
   is empty — likely a reset or a fresh volume.
4. **`datacore diagnose`** — create a support bundle you can hand to
   vendor support without exposing raw secrets or raw event content.
   Bundle contents and redaction rules are documented in
   [diagnostics.md](diagnostics.md).

If none of those resolve it, `docker exec datacore sh` gets you a shell
inside the shipped container for further probing. The customer image is
compiled, so use the built-in `/app/datacore` subcommands rather than
expecting a source tree or `bun run` workflow. The `datacore` user owns
`/var/lib/datacore` and `/app`.

---

## What's *not* in v1

Listed explicitly so the gaps are visible rather than implied:

- **No request-level metrics.** No requests/sec, no per-route latency,
  no per-route error count. Exposing these requires a metrics library
  and per-handler instrumentation; both are follow-on work.
- **No log aggregation guidance for specific vendors.** The JSON-line
  shape works with any log collector that can parse JSON; pick yours.
- **No tracing.** No OpenTelemetry instrumentation. A trace ID per
  request would help correlate logs across handler ↔ service ↔
  adapter calls; reserved for the slice that adds metrics counters.
- **No dashboard templates.** The recommended alerts above are the
  canonical reference; tooling-specific dashboards are out of scope
  for runtime documentation.

If you need any of these, open a request — the runtime's structural
discipline (drift gates, contract source-of-truth) means adding them
is mechanical, not architectural.
