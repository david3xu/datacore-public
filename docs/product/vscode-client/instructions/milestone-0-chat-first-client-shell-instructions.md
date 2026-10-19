# Datacore VS Code Client Milestone 0 Instructions

Last updated: 2026-06-24

## Purpose

Start fresh. Build the canonical VS Code client under:

```text
clients/vscode-extension/
```

Do not continue by adding Chat inside `packages/vscode-extension`. That package is prototype/history, not the long-term product location.

## Required read order

1. `docs/product/vscode-client/design/product-architecture.md`
2. `docs/product/vscode-client/design/roadmap.md`
3. this instruction doc
4. historical prototype docs only if needed for reference:
   - `docs/product/vscode-extension/`

## Required source shape

Create the new client with this product structure:

```text
clients/vscode-extension/
  package.json
  tsconfig.json
  README.md
  src/
    extension.ts
    chat/
      chat-controller.ts
      chat-panel.ts
      chat-messages.ts
      chat-context.ts
      chat-state.ts
    runtime/
      runtime-client-adapter.ts
      runtime-capabilities.ts
    commands/
      open-chat.ts
      ask-datacore.ts
    shared/
      config.ts
      escape.ts
      errors.ts
  media/
  tests/
```

This shape may be adjusted only if the implementation report explains why. Chat must remain a top-level feature area under `src/chat/`.

## Product requirements

1. Datacore Chat is the primary UI.
2. Do not include Mission Control, dashboard, task board, worker board, timeline/evidence, or code-change UI in Milestone 0.
3. Activity-bar and command palette should lead users to Chat.
4. The first screen should invite the user to ask Datacore.
5. Runtime configuration state must be visible and honest.

## UX requirements

Chat shell must include:

1. title: **Datacore Chat**
2. prompt input
3. send action / Enter-to-send
4. visible context chips for workspace/current file/selection state
5. empty transcript area
6. Runtime status area

No live assistant answer is required in Milestone 0.

## Boundaries

Forbidden:

1. direct MCP calls
2. direct Coordinator/Gateway/worker-supervisor calls
3. shell execution
4. imports from `services/runtime/src`
5. hidden polling/timers
6. apply/reject/stage/revert/merge behavior
7. treating `packages/vscode-extension` as the canonical product client
8. Mission Control or dashboard placeholders

Allowed:

1. VS Code extension scaffold code
2. local UI state for the chat shell
3. configuration reads for Runtime URL/token/project
4. health/readiness placeholder wiring if implemented through a local adapter boundary

## Documentation requirements

Create/update:

1. `clients/vscode-extension/README.md`
2. implementation report:

```text
docs/product/vscode-client/reports/milestone-0-implementation-report.md
```

Report must include:

1. source layout
2. chat-first UX summary
3. command/activity-bar behavior
4. Runtime boundary status
5. why `clients/vscode-extension` was used instead of `packages/vscode-extension`
6. validation results
7. manual F5 status
8. audit grep results
9. features intentionally not implemented
10. confirmation that no previous dashboard/Mission Control features were included

## Validation

Run the client compile/check commands created by the milestone.

Run from repo root:

```bash
./scripts/check-docs.sh
```

Run audit greps over `clients/vscode-extension/src` and explain benign matches:

```bash
grep -rnE "services/runtime/src|child_process|exec\(|spawn\(|execSync|spawnSync" clients/vscode-extension/src || true
grep -rnE "mcp|coordinator|gateway|worker.?supervisor" clients/vscode-extension/src || true
grep -rnE "apply|reject|stage|unstage|revert|discard|checkout|merge|worktree" clients/vscode-extension/src || true
grep -rnE "setInterval|startAutoRefresh|scheduleRefresh|poll" clients/vscode-extension/src || true
```

## Done criteria

Milestone 0 is complete when:

1. `clients/vscode-extension` exists.
2. Chat is the default VS Code product entry.
3. No Mission Control/dashboard features are included.
4. The new source structure does not reproduce the dashboard-first package shape.
5. Validation passes.
6. A report exists under `docs/product/vscode-client/reports/`.
