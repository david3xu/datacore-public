# Role-Scoped Tool Bundles

Last updated: 2026-05-16

## Purpose

This document defines the target operating model for reducing Datacore's
MCP tool surface per AI role.

The goal is not to remove Runtime tools. Runtime remains the authority
that owns the complete tool set. The goal is to advertise, grant, and
enforce smaller role-scoped bundles so each front door or worker sees only
the tools needed for its job.

## Problem

The Datacore MCP surface currently exposes the full tool list to general
agents. That is simple, but it has three costs:

1. larger tool context for every AI worker
2. weaker least-privilege boundaries between planning, execution, review,
   graph, memory, and operator roles
3. higher chance that a worker chooses a powerful front-door or operator
   primitive instead of the narrow lifecycle primitive it should use

## Core rule

Tool availability should follow role and skill, not convenience.

Runtime should still own all tools, but a worker should only receive the
bundle its authenticated role needs. UI hiding is not enough; Runtime must
also reject unauthorized tool calls by authenticated identity or role.

## Current status

The first enforceable slice is landed in source:

- The explicit role-skill contract lives in
  `packages/runtime-contracts/src/role-skills.ts`; Runtime and Coordinator
  both consume that contract instead of carrying separate role/identity maps
- Runtime owns canonical tool membership for each bundle in
  `services/runtime/src/platform/contracts/mcp-tools.ts`
- Runtime derives default bundle grants from the authenticated MCP identity
- MCP clients can request a narrower bundle with the
  `X-Datacore-MCP-Tool-Bundle` header, but the header cannot widen the
  authenticated identity grant
- `tools/list` returns only tools in the effective identity/requested bundle
- `tools/call` independently rejects calls outside the effective bundle
- Local Edition Claude Desktop, Codex, and Copilot launcher paths pass
  role-appropriate bundles
- Coordinator executor profiles now declare `mcp_tool_bundles`; config load
  validates the declared bundle against the target agent grant mapping
- Coordinator publishes `mcp_tool_bundles` in the executor-capability
  projection, so Runtime preflight and operator status can audit which
  role/tool grant a routed worker is expected to hold
- Coordinator routing can honor task context keys such as
  `required_mcp_tool_bundle` or `required_mcp_tool_bundles` when a task
  needs an explicit bundle
- A trusted `lifecycle_operator` bundle is available for lifecycle recovery
  and closure sessions. It can repair stuck review/wake/closure state and
  write auditable ledger closure evidence without widening the human
  front-door bundle.

## Target bundles

| Bundle | Intended roles | Tool families |
| --- | --- | --- |
| `front_door` | Claude Desktop, Claude Code front door, human-facing planner | briefing, health, next action, planning ledgers, task shaping, lifecycle start, project queue, questions, memory search/warm-start |
| `implementation_worker` | Codex and implementation-oriented AI workers | task read/update, facts/search, graph append, evidence logging, send to review |
| `review_worker` | reviewer workers | review handoff/evidence, record verdict, request rework, graph reads, task read/update |
| `lifecycle_operator` | trusted recovery and closure operator sessions only | task/team reads, blockers, wake/continue, review verdict repair, task status repair, planning ledger closure/evidence |
| `coordinator_operator` | Coordinator/operator diagnostics | workers, wake/claim/release/continue, blockers, staffing, workflow queue |
| `graph_specialist` | graph/doc specialist or extractor | graph append/read/history/snapshot/neighborhood/gaps |
| `memory_specialist` | memory compression/capture worker | facts, search, questions, compression candidates, memory/task evidence writes |

The bundle names are product vocabulary. Exact tool membership should be
defined in code as data, not duplicated in launcher scripts.

## Target code file changes

First implementation slice:

1. `services/runtime/src/platform/contracts/mcp-tools.ts` — landed
   - add canonical bundle definitions next to MCP tool contracts
   - expose helpers such as `mcpToolsForBundle()` and
     `requiredMcpToolBundles()`
2. `services/runtime/src/transport/mcp/index.ts` — landed
   - filter `tools/list` by authenticated identity and optional requested
     bundle
   - reject requested bundles outside the authenticated identity grant
3. `services/runtime/src/transport/mcp/dispatch-tool-call.ts` — landed
   - reject tool calls not permitted by the caller's bundle, even if the
     caller discovered the tool from another client
4. `packages/runtime-contracts/src/role-skills.ts` — landed
   - define the explicit role-skill vocabulary, target-agent match rules, and
    expected MCP bundle grants consumed by Runtime and Coordinator
5. `services/runtime/src/platform/contracts/mcp-tools.ts` — landed
   - use the role-skill contract plus admin/legacy identity state to resolve
    effective role/bundle grants
   - keep tool membership explicit and auditable in Runtime code
6. `deploy/local-edition/support/datacore-local-mcp-bridge.ts` — landed
   - pass the intended bundle for each Local Edition launcher based on
     `--agent-id` or a new explicit `--tool-bundle` argument
7. Local Edition's former `codex-azure.ts` and `copilot-azure.ts` launchers —
   landed historically, then removed in remediation Stage 3. Official CLI
   worker processes receive the role-scoped bundle through the bridge's
   direct CLI invocation; no custom Azure wrapper is installed.
8. `services/coordinator/src/executor/` — landed
   - add executor-profile bundle metadata so Coordinator dispatch chooses
     a worker whose role can access the needed tool bundle
   - publish profile bundle metadata in the executor-capability projection
9. `services/runtime/contracts/mcp/*.json` — not needed for first slice
   - update affected tool descriptions or add a role/bundle read tool only
     if operators need to inspect grants from MCP
10. Tests — landed
   - `services/runtime/tests/platform/*mcp*.test.ts`
   - `deploy/local-edition/support/*mcp*.test.ts`
   - Coordinator executor/profile tests for bundle validation, routing, and
     projection metadata

## Enforcement model

The final behavior should have two gates:

1. `tools/list` returns only tools granted to the authenticated identity,
   optionally narrowed by a requested bundle.
2. `tools/call` independently checks the same grant and returns an
   authorization error for tools outside the bundle.

The second gate is mandatory. A worker may cache an old tool list, paste a
manual call, or use a different MCP client. Runtime must enforce the
boundary at call time.

Authorization failures should be actionable. Runtime returns structured
`remediation` details for missing bundle grants, missing tool-action grants,
missing write scopes, and source/identity mismatches. Operators should use the
reported `remediation_kind` before guessing at lifecycle state:

| Remediation kind | Meaning | Typical action |
| --- | --- | --- |
| `mcp_tool_bundle_grant_required` | The requested MCP bundle is not granted to the authenticated identity. | Request one of the granted bundles or switch to an identity with the intended bundle. |
| `mcp_tool_action_grant_required` | The tool call is outside the active bundle. | Use an exposed tool or switch to a lifecycle/operator bundle when doing recovery. |
| `runtime_agent_scope_required` | The token lacks the Runtime scope needed by the route/tool. | Refresh or replace the token with the required write scopes. |
| `runtime_write_source_mismatch` | The write `source` does not match the effective authenticated agent. | Use the authenticated agent as source or route through a forwarding-capable identity. |

Coordinator propagates Runtime write-permission failures from worker
writeback into task blocker context as
`remediation_kind=runtime_write_permission_required` when it can still write
the escalation. If Coordinator itself cannot write to Runtime, inspect the
Runtime client error detail and refresh the Coordinator/worker Runtime token.

## Rollout

Roll out in stages:

1. add bundle definitions and tests while preserving the full default
   surface
2. allow Local Edition launchers to request a bundle
3. enforce bundle filtering for worker launchers first
4. keep a full `front_door` or `operator` bundle for human-facing
   troubleshooting
5. make Coordinator executor profiles declare required bundles

## Review discipline

Reviewers should reject a tool-bundling change when:

- bundle membership is duplicated in multiple scripts instead of one code
  authority
- `tools/list` is filtered but `tools/call` is not enforced
- a worker profile receives front-door or operator tools without an
  explicit reason
- fallback grants silently widen to the full tool surface
- docs describe a bundle that code cannot prove
