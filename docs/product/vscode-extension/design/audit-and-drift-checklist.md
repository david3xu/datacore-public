# Datacore for VS Code Audit and Drift Checklist

Last updated: 2026-06-24

## Purpose

Use this checklist before and after every Datacore for VS Code implementation milestone.

The goal is to prevent drift between:

1. product roadmap
2. milestone instructions
3. Runtime contracts
4. extension implementation
5. user-visible behavior
6. documentation

Development must follow:

> roadmap -> milestone design -> implementation -> validation

If implementation needs behavior that is not already designed, update the relevant Markdown design or instruction doc before adding the feature.

## Required read order

Before implementation, read:

1. `docs/product/vscode-extension/design/roadmap.md`
2. current milestone instruction doc
3. `docs/product/vscode-extension/design/worker-visibility.md`
4. `docs/product/vscode-extension/design/change-visibility-and-conflicts.md`
5. this audit checklist

For Runtime API work, also check the contract anchors named in the milestone instruction doc.

## Design drift checks

Answer "yes" to all before coding:

| Check | Expected answer |
| --- | --- |
| Is the feature inside the current milestone scope? | Yes |
| Is the user-visible behavior described in a roadmap or milestone doc? | Yes |
| Are any new commands, settings, panels, or states documented? | Yes |
| Are worker/code visibility features deferred unless the current milestone explicitly includes them? | Yes |
| Are conflict-handling assumptions consistent with task-scoped change sets? | Yes |
| Are Rust-ready boundaries preserved through contract-first Runtime APIs? | Yes |

If any answer is "no", stop and update design docs first.

## Runtime contract drift checks

For every Runtime call:

1. Use documented HTTP/MCP contracts, not backend implementation files.
2. Keep Runtime API calls behind the extension client boundary.
3. Do not import from `services/runtime/src`.
4. Do not hardcode Runtime internals that should come from contracts or settings.
5. Keep request and response types local to the client boundary until generated contract types exist.
6. Treat Runtime as the source of truth for tasks, lifecycle, evidence, audit, and worker state.

For Milestone 2, use only:

```text
POST /api/v1/tasks
GET /api/v1/tasks
```

Do not call Coordinator, Gateway, worker supervisors, or local shell scripts.

## Feature drift checks

Do not add these unless the active milestone explicitly requires them:

1. chat agent behavior
2. automatic code edits
3. code diff visibility
4. worker launch/control buttons
5. multi-worker conflict resolution
6. memory search UI
7. review/rework controls
8. local Runtime installer/setup wizard
9. direct Coordinator or Gateway integration
10. secret/token migration beyond the milestone scope

These are planned product capabilities, but they must land through their own designed milestones.

## Code visibility and conflict checks

Any future code-change feature must follow `change-visibility-and-conflicts.md`.

Minimum rules:

1. Show code changes as task-scoped change sets, not one global AI diff.
2. Link each change set to task id, worker id, base revision, changed files, evidence, and status.
3. Detect same-file, same-range, stale-base, and missing-evidence conflicts.
4. Let users apply, reject, or inspect change sets per task.
5. Never silently merge competing worker changes.

Milestone 2 must not implement code-change visibility yet.

## Documentation drift checks

After implementation, update docs when behavior changes:

1. Update `packages/vscode-extension/README.md` for new commands, settings, setup, and validation steps.
2. Update the current milestone instruction doc if implementation found a constraint or changed scope.
3. Update `docs/product/vscode-extension/design/roadmap.md` if sequencing, phase scope, or done criteria changed.
4. Update `docs/product/vscode-extension/design/worker-visibility.md` or `design/change-visibility-and-conflicts.md` only when worker/code visibility design changes.
5. Update `docs/documentation-map.md` when adding a new active doc.

Do not create competing docs for the same topic. Update the authority doc instead.

## Validation commands

Run the affected extension check:

```bash
cd packages/vscode-extension && bun run check
```

Run the docs guard after Markdown changes:

```bash
./scripts/check-docs.sh
```

For broader product or packaging changes, also run:

```bash
./scripts/product-health.sh --quick
```

## Handoff requirement

Every developer handoff should state:

1. which milestone was implemented
2. which design docs were followed
3. which Runtime contracts were used
4. which docs were updated
5. which validation commands passed
6. which planned features were intentionally not implemented

This keeps Datacore extension work auditable and prevents feature drift.
