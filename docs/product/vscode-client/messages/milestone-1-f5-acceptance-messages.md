# Datacore VS Code Client Milestone 1 F5 Acceptance Messages

Last updated: 2026-06-24

## Acceptance message

```text
Continue from the completed Datacore VS Code Client Milestone 1 implementation.

This is not a fresh-start task. Use the current M1 implementation and report as the baseline.

Goal:
Close the remaining Milestone 1 manual F5 acceptance gate for the chat-only VS Code client.

Read:
1. docs/product/vscode-client/instructions/milestone-1-f5-acceptance-instructions.md
2. docs/product/vscode-client/reports/milestone-1-implementation-report.md
3. docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md
4. clients/vscode-extension/README.md
5. clients/vscode-extension/src/chat/chat-controller.ts
6. clients/vscode-extension/src/chat/chat-panel.ts
7. clients/vscode-extension/src/runtime/runtime-client-adapter.ts

Task:
Run the VS Code Extension Development Host from clients/vscode-extension and manually verify the Milestone 1 UI states.

Checklist:
1. Chat opens as the primary Datacore view.
2. No Mission Control, dashboard, task board, worker board, timeline/evidence, code-change UI, Plan selector, or Agent selector appears.
3. Empty or cleared datacore.runtimeUrl shows a clear not-configured state.
4. Bad Runtime URL or Runtime down shows disconnected/unreachable state.
5. Running Runtime shows ready or degraded status correctly.
6. Missing token shows token-missing identity state.
7. Rejected token shows unauthorized state.
8. Valid token resolves identity without rendering the token value.
9. Submitting a prompt never fabricates an assistant answer.
10. If valid token and datacore.project are configured, prompt submission records an inspectable Runtime request/task and shows task_id / event_id.
11. Runtime task/request status is visually distinct from an assistant answer.

Boundaries:
- Do not add new product features.
- Do not start M2 implementation.
- Do not add dashboards or old prototype surfaces.
- Do not call MCP, Coordinator, Gateway, worker supervisors, or service internals.
- Do not render or log token values.
- Do not invent a Runtime chat/conversation API.
- Do not fabricate assistant answers.

If issues are found:
- Fix only M1 acceptance bugs.
- Update docs/product/vscode-client/reports/milestone-1-implementation-report.md section 9 with the real F5 result and any fixes.
- Re-run:
  - cd clients/vscode-extension && bun run check
  - cd clients/vscode-extension && rm -rf out && bun run compile
  - ./scripts/check-docs.sh

If only the report is updated:
- Run ./scripts/check-docs.sh

Required output:
- PASS or REWORK NEEDED.
- If PASS, list the verified UI states and the report update path.
- If REWORK NEEDED, list exact file-level fixes, validation results, and remaining blocker.
```

