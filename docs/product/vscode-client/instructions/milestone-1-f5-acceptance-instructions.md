# Datacore VS Code Client Milestone 1 F5 Acceptance Instructions

Last updated: 2026-06-24

## Purpose

Close the remaining manual VS Code acceptance gate for Milestone 1.

Milestone 1 implementation is already complete and audited. This task does not start a new milestone and does not redesign the client. It verifies the current chat-only implementation in the VS Code Extension Development Host.

## Baseline

Use the current Milestone 1 implementation and report as the baseline:

```text
clients/vscode-extension/
docs/product/vscode-client/reports/milestone-1-implementation-report.md
docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md
```

Do not treat this as a fresh developer onboarding task. The worker should continue from the completed Milestone 1 implementation and the audit result.

## Required read order

1. `docs/product/vscode-client/reports/milestone-1-implementation-report.md`
2. `docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md`
3. `clients/vscode-extension/README.md`
4. `clients/vscode-extension/src/chat/chat-controller.ts`
5. `clients/vscode-extension/src/chat/chat-panel.ts`
6. `clients/vscode-extension/src/runtime/runtime-client-adapter.ts`

## Scope

Verify Milestone 1 manually in VS Code:

1. open `clients/vscode-extension` in VS Code
2. press F5 to launch the Extension Development Host
3. exercise the chat panel states listed below
4. update the Milestone 1 report with the real F5 result

Allowed fixes are limited to Milestone 1 acceptance bugs found during this manual pass.

## Acceptance checklist

1. Chat opens as the primary Datacore view.
2. No Mission Control, dashboard, task board, worker board, timeline/evidence, code-change UI, Plan selector, or Agent selector appears.
3. Empty or cleared `datacore.runtimeUrl` shows a clear not-configured state.
4. Bad Runtime URL or Runtime down shows a disconnected/unreachable state.
5. Running Runtime shows ready or degraded status correctly.
6. Missing token shows token-missing identity state.
7. Rejected token shows unauthorized state.
8. Valid token resolves identity without rendering the token value.
9. Submitting a prompt never fabricates an assistant answer.
10. If valid token and `datacore.project` are configured, prompt submission records an inspectable Runtime request/task and shows `task_id` / `event_id`.
11. Runtime task/request status is visually distinct from an assistant answer.

## Boundaries

Do not:

1. start Milestone 2 implementation
2. add new product features
3. add Mission Control, dashboard, task-board, worker-board, timeline/evidence, or code-change UI
4. add Plan or Agent mode selectors
5. call MCP, Coordinator, Gateway, worker supervisors, or service internals
6. render or log token values
7. invent a Runtime chat/conversation API
8. fabricate assistant answers

## Report update

Update section 9 of:

```text
docs/product/vscode-client/reports/milestone-1-implementation-report.md
```

The update must state:

1. whether the F5 pass was completed
2. the VS Code manual states verified
3. any fixes made during the pass
4. any remaining manual or environment limitation

Do not describe planned features as implemented.

## Validation

If the F5 pass requires code or docs changes, run:

```bash
cd clients/vscode-extension && bun run check
cd clients/vscode-extension && rm -rf out && bun run compile
./scripts/check-docs.sh
```

If only the report is updated, run:

```bash
./scripts/check-docs.sh
```

## Required output

Return one of:

1. `PASS` — with the verified states and the report update path.
2. `REWORK NEEDED` — with concrete file-level issues, fixes made, and validation results.

