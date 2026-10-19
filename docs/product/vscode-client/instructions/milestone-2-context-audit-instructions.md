# Datacore VS Code Client Milestone 2 Context Audit Instructions

Last updated: 2026-06-25

## Purpose

Audit the completed Milestone 2 implementation for the chat-only VS Code client.

This is a review task. Do not implement new features. Only make changes if the audit finds a concrete defect that must be fixed before approval.

## Baseline

Milestone 2 should already be implemented under:

```text
clients/vscode-extension/
```

The implementation report should exist at:

```text
docs/product/vscode-client/reports/milestone-2-implementation-report.md
```

## Required read order

1. `docs/product/vscode-client/design/product-architecture.md`
2. `docs/product/vscode-client/design/roadmap.md`
3. `docs/product/vscode-client/previews/milestone-2-context-preview.md`
4. `docs/product/vscode-client/instructions/milestone-2-context-implementation-instructions.md`
5. `docs/product/vscode-client/reports/milestone-2-implementation-report.md`
6. `clients/vscode-extension/README.md`
7. actual source under:
   - `clients/vscode-extension/package.json`
   - `clients/vscode-extension/src/chat/`
   - `clients/vscode-extension/src/runtime/`
   - `clients/vscode-extension/src/shared/`

## Audit goal

Decide whether Milestone 2 is acceptable as implemented.

The implementation is acceptable only if it preserves the chat-only product direction, sends selected text only when explicitly attached, keeps attachment bounded by one canonical config-backed limit, and remains honest that memory/search is unavailable or not supported on the current published front-door surface.

## Audit questions

Answer every question from source, not only from the report:

1. Does Chat remain the only product surface?
2. Does selected-text attachment require explicit user action?
3. Is selected text bounded by one canonical config-backed limit?
4. Are oversize selections refused, not silently truncated?
5. Is attached selected text sent only through `POST /api/v1/tasks` `body.context.metadata`?
6. Are task metadata values string-shaped and documented?
7. Does the transcript state what context was or was not included?
8. Does memory/search remain honest `not_supported` / `unavailable` behavior?
9. Are fake memory/search results avoided?
10. Are MCP, Coordinator, Gateway, worker-supervisor, `services/runtime/src`, `/search`, `/memory`, `/chat`, `/conversation`, streaming, `/api/v1/warm-start`, and `/api/v1/events` avoided?
11. Are token values never rendered or logged?
12. Are fake assistant answers avoided?
13. Are hidden polling/timers avoided?
14. Do validation and audit grep results match the actual source?
15. Does the implementation report avoid overclaiming manual F5 or live Runtime coverage?

## Required validation

Run:

```bash
cd clients/vscode-extension && bun run check
cd clients/vscode-extension && rm -rf out && bun run compile
./scripts/check-docs.sh
```

Run these audit greps over `clients/vscode-extension/src` and explain any benign matches:

```bash
rg -n "services/runtime/src|child_process|exec\\(|spawn\\(|execSync|spawnSync" clients/vscode-extension/src
rg -n "mcp|coordinator|gateway|worker.?supervisor" clients/vscode-extension/src
rg -n "Mission Control|dashboard|worker board|task board|timeline|evidence|code-change" clients/vscode-extension/src
rg -n "apply|reject|stage|unstage|revert|discard|checkout|merge|worktree" clients/vscode-extension/src
rg -n "setInterval|startAutoRefresh|scheduleRefresh|poll" clients/vscode-extension/src
rg -n "/search|/memory|/chat|/conversation|stream" clients/vscode-extension/src
```

## Required output

Return one of:

```text
# APPROVE
```

or:

```text
# REWORK NEEDED
```

If approved, include:

1. concise audit summary
2. answers to the audit questions
3. validation results
4. constraints that must carry into Milestone 3
5. any remaining manual F5 or live Runtime limitation

If rework is needed, include:

1. exact file-level issues
2. why each issue violates the instructions or preview
3. required fixes
4. validation that must be rerun after fixes

