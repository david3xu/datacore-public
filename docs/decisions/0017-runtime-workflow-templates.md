# ADR 0017 — Runtime Workflow Templates

- **Status**: Proposed
- **Date**: 2026-05-03
- **Supersedes**: none

## Context

Front-door agents (Claude Desktop, Claude Code, future ones) re-derive
the shape of common work every session: "run a smoke test of the
dispatch loop," "audit the codebase for hardcoded values," "promote
the operating discipline playbook." Each such recurring shape is
re-scoped from scratch, costing real time and producing inconsistent
results across sessions.

The Runtime today exposes lifecycle primitives — `start_task`,
`update_task`, `task_complete`, plus the supporting `log_event` and
read tools — but no surface that lets a front-door agent ask "what
named workflow shapes does this project support?" and instantiate one.

ADR 0009 locks the platform audit event vocabulary. ADR 0010 locks
the deploy topology. This ADR sits below both: it does not introduce a
new event type, does not change the lifecycle vocabulary, and does
not alter deploy topology.

`docs/architecture/routines-inspired-workflow-improvements.md`
proposed three Routines-inspired workflow ideas. This ADR is the
small-scope realization of Proposal 1 (saved workflow templates) — a
front-door read surface plus a thin instantiation wrapper, no new
event type required.

## Decision

The Runtime gains two new MCP tools that surface saved **workflow
templates** as deploy-time configuration data:

- `get_workflow_templates` — read-only, returns the loaded template
  set for the requesting project scope
- `instantiate_template` — thin wrapper that validates the template
  id, materializes a `task_start` event, and stamps `template_id` and
  `template_version` into the event `context`

Templates live in a JSON document at a path named by a new optional
env var. When the env var is unset, both tools return an empty
template set and behavior is bit-identical to today — no upgrade impact.

### Surface

#### Configuration

A new optional Runtime config field `workflowTemplatesPath` populated
by `DATACORE_WORKFLOW_TEMPLATES_PATH`. When unset, the Runtime starts
without any templates loaded; the new MCP tools return empty results.
When set, the JSON document is parsed at startup and validated; any
validation error fails the Runtime startup loud rather than producing
silent template-load failures at request time.

#### Document shape

```json
{
  "templates": [
    {
      "id": "smoke-test-dispatch-loop",
      "version": "v1",
      "summary": "End-to-end dispatch-loop smoke test",
      "task_type": "verification",
      "default_assigned_to": "claude-desktop-local",
      "task_id_prefix": "DCP-SMOKE",
      "prompt": "...prompt body the front-door uses..."
    }
  ]
}
```

The fields above are the v1 contract; additional optional fields can
be added without breaking older documents.

#### `get_workflow_templates`

Read-only. Required scope: `events:read`. Returns the loaded template
set, optionally narrowed by an `id` argument for fetching one
template's full body.

#### `instantiate_template`

Required scope: `tasks:write`. Required arguments: `template_id`,
`source`, `task_id`. Optional: `project`, `assigned_to`,
`task_type_override`, `summary_override`, `extra_context`. Behavior:

1. Look up template by id; fail with `404` shape if missing
2. Compute the effective task fields by merging template defaults
   with caller overrides (caller wins)
3. Build the event context including `template_id` and
   `template_version` so any downstream audit can correlate the
   produced task to its template
4. Call the existing `TasksService.startTask` — the same code path
   `start_task` uses today
5. Return the same envelope `start_task` returns

No new event type. The produced event is `type: "task_start"` exactly
as today, with two additional context keys.

### Where each piece lives

- **Contracts**:
  `services/runtime/contracts/mcp/get_workflow_templates.json` and
  `services/runtime/contracts/mcp/instantiate_template.json`
- **Service module**:
  `services/runtime/src/features/templates/service.ts`,
  `services/runtime/src/features/templates/handlers.ts`
- **Registry**: `TOOL_FILES` list and `MCP_TOOL_SCOPE_TABLE` in
  `services/runtime/src/platform/contracts/mcp-tools.ts`
- **Dispatcher**: two new switch cases in
  `services/runtime/src/transport/mcp/index.ts`
- **Bootstrap**: service constructed in
  `services/runtime/src/app/runtime.ts` next to other front-door
  services
- **Operator example**:
  `deploy/runtime/workflow-templates.example.json` with placeholder
  values, never project-specific literals

### Audit

The instantiation event is a normal `task_start` carrying
`template_id` and `template_version` in its context. No additional
event types. Any audit query that already filters on `task_start`
events can pick out template-instantiated tasks by
`context.template_id`.

## Why this shape

### Chosen because

- It uses existing event types, so ADR 0009's audit vocabulary stays
  unchanged.
- Operators see a single new env var and one JSON file to author —
  no schema migrations, no compatibility-matrix amendment.
- The unset case is bit-identical to today, so any upgrade can ship
  without behavior change.
- Both new tools follow the existing read/write tool split with the
  same scope rules already declared in ADR 0008.
- Templates are deploy-time data, not runtime state, so they live in
  a JSON file the operator owns — same shape as
  `executors.quickstart.json` and the freshly-added
  `dispatch-filter.json`.
- Front-door agents discover templates through a real Runtime surface
  rather than per-client config, so Claude Desktop and Claude Code
  share one source of truth.

### Rejected now

- **Templates as a new event type** (e.g. `workflow_template`).
  Rejected. Would amend ADR 0009. The use case doesn't need durable
  per-template history; templates are deploy-time and the operator
  edits them via git. A future ADR can promote them to event-sourced
  if a real workflow needs version history at the event-log layer.
- **Templates as Coordinator-side config.** Rejected. Templates are
  about *front-door scoping of new work*, not Coordinator dispatch.
  Wrong service plane.
- **Front-door-tool-local templates.** Rejected. Different agents
  (Claude Desktop, Claude Code, future ones) wouldn't share them.
  Single source of truth in Runtime is the right choice.
- **Inline template prompts in the `instantiate_template` arguments.**
  Rejected. The point is to save the prompt in one place and reuse it.
  Inline prompts defeat the proposal.
- **Variable substitution / templating language inside template
  prompts.** Rejected for v1. Strings are strings. A future ADR can
  add `{{var}}` substitution if a real workflow needs it.

## Consequences

### Positive

- Front-door agents stop re-deriving common work shapes; "run the
  smoke test" becomes `instantiate_template("smoke-test-dispatch-loop")`.
- The team's accumulated knowledge of canonical workflow shapes
  becomes a reviewable artifact in deploy config, not chat memory.
- A new agent joining a project lists templates and learns the
  workflow vocabulary the team has stabilized.
- Audit queries can correlate produced tasks back to template ids
  without any new event-type surface area.

### Negative

- One more deploy artifact to keep current. Mitigated by making it
  optional and the unset case a no-op.
- Drift between template prompt and the actual project shape becomes
  possible. Mitigated by reviewing templates the same way any other
  deploy artifact is reviewed.
- Template ids become a small namespace that needs to stay stable
  across versions. Acceptable cost.

## Review triggers

Revisit this ADR if:

- A real workflow needs durable per-template version history at the
  event-log layer.
- Two or more front-door agents need to share template state
  through a path other than this MCP surface.
- Operators report that template authoring needs validation richer
  than schema validation (e.g. dry-run instantiation).
- Variable substitution in prompts becomes load-bearing for any
  workflow.

## Subsequent operational guidance

This ADR's reference to `start_task`, `update_task`, `task_complete`,
and `log_event` describes the Runtime MCP vocabulary at the time of
acceptance. The current per-role bundle membership for each of those
tools — including the fact that `log_event` is not on the `front_door`
bundle and that `start_task` is in the `scope` table but not in any
bundle today — is documented in
`docs/operations/front-door-mcp-tool-surface.md`. This ADR's content is
not retroactively changed by that scoping; the surface is owned in code
at `services/runtime/src/platform/contracts/mcp-tools.ts`.
