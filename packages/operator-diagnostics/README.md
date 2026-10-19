# Operator Diagnostics Package

Shared operator-facing diagnostics and readiness primitives used by
product-health, product-doctor, local entry setup/status, AI client config, and
release-readiness commands.

Ownership:

- sanitized support-bundle path and content policy
- support-bundle staging helpers
- product readiness event summaries, verdict counts, and diagnostic task-draft
  creation/Markdown rendering
- operator-only HTTP/readiness probe helpers
- product-health static guard helpers for symlinks, generated state, and executable local paths
- small deterministic time, slug, and JSON helpers

Does not own:

- service runtime behavior
- deployment topology or Local Edition launchers
- authenticated Coordinator/Gateway Runtime client behavior

Internal layout:

- `src/product-readiness/` owns shared product-health/product-doctor readiness
  event vocabulary, JSONL validation/recording and summaries, plus task-draft
  primitives. Its finite pass/fail and blocked/warning/info labels are shared
  by both producers; optional in-memory retention stays aligned with JSONL.
- `src/product-health/` owns product-health lane orchestration, gate events,
  support-bundle creation, task-draft wiring, and repository guard commands
  behind the `product-health` and `product-health-guards` package entry points.
- `src/product-doctor/` owns product-doctor CLI orchestration, gate execution,
  support-bundle creation, task-draft wiring, and URL selection behind
  the stable public `product-doctor` export.
- `src/docker-compose.ts` owns Compose plugin detection and shared command
  construction; Product Doctor keeps its fallback status-command policy local.
- `src/http/urls.ts` owns Runtime base, MCP, and ready-URL conversions;
  Product Doctor keeps expected-MCP-URL source selection local. `requests.ts`
  owns authenticated JSON requests, and `probes.ts` owns endpoint checks and
  readiness polling.
- `src/client-cutover/` owns READY1-era client cutover snapshot,
  observation, and disablement-preflight primitives behind stable public command
  exports; `git-metadata.ts` shares repository-state capture while observation
  adds its status fingerprint; `cutover-summary.ts` owns ordered summary paths
  and parsing shared with Product Doctor and the disablement preflight.
- `src/workflow-cutover/` owns Coordinator/workflow cutover report, client-audit
  bundle, and legacy fallback incident logging primitives behind stable public
  command exports.
- `src/local-environment/` owns local env, service env, worker registry config,
  and local bootstrap orchestration behind the stable bootstrap-platform package
  export.
- `src/agent-trace-bundle/` owns Runtime event mapping, run-log discovery and
  exact task joining, stream-log parsing, Markdown document generation, and
  bundle orchestration; `event-normalization.ts` owns effective attributed
  views shared by rendering and summaries; `event-time.ts` owns
  occurrence-time parsing, comparison, and ISO formatting; `run-logs.ts`
  parses/joins logs; `render.ts` formats per-task evidence; and `documents.ts`
  renders bundle-level indexes and README.
- `src/local-entry/active-workspace.ts` owns workspace discovery and matching;
  `active-workspace-status.ts` maps candidates to status diagnostics, while
  `status-probe.ts` owns endpoint and config verification.
- `src/doc-guards/` owns documentation authority, doc command, and language
  policy guard implementations behind the stable doc-guards package export.
- `src/platform-live-inventory/` owns platform live-inventory discovery, probing,
  rendering, and CLI entrypoint behavior behind the stable platform-live-inventory
  package export.
- `src/http/probes.ts` owns operator-only HTTP/readiness probes and their shared
  `OperatorHttpProbeResult` contract; `requests.ts` owns authenticated JSON
  requests used by MCP and Notion clients.
- `src/phd-notion-sync/` owns the PhD vault sync: `index.ts` handles CLI
  orchestration, `env.ts` loads optional ignored local settings, `markdown.ts`
  reads and converts vault files, `client.ts` owns Notion HTTP, and `sync.ts`
  owns database/page synchronization. Process environment values take
  precedence over local settings.
- Feature folders such as `local-entry/` and `client-config/claude-desktop/`
  own command-specific orchestration behind stable package export paths.
