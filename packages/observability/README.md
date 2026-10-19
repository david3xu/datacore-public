# @datacore/observability

Private workspace package. Import supported features through their declared
subpaths; there is no package-root aggregator.

Observability product features with no deployment-topology coupling:

- `litellm-cost-middleware` — the LiteLLM cost-accounting proxy daemon
  (request/usage JSONL, pricing table, per-request cost rollup source).
  Executable entrypoint; the Local Edition bundle ships a thin shim at
  `deploy/local-edition/support/litellm-cost-middleware.ts` that the
  start/stop launchers spawn by built-artifact path.
- `dashboard-graph-contract` — the pure data contract for the local
  dashboard graph view.
- `implementation-pipeline` — a pure status-section projection over Runtime
  task and team-state data.

Deploy-WIRED observability surfaces intentionally stay in
`deploy/local-edition/support` (datacore-status, doctor,
dashboard-server, dashboard-graph): they load bundle env, compose
state, and install structures — moving them would invert the
package->deploy dependency direction. See diagnostic audit 2026-06-12,
decision 019ebb26-fcb8.
