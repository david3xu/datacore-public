# Datacore VS Code Client Documentation

Last updated: 2026-06-24

## Purpose

This directory is the active authority for the Datacore VS Code client.

The VS Code client is a user-facing front-door app, not a reusable shared package. The long-term repo shape starts from:

```text
clients/
  vscode-extension/        # VS Code product client: Chat first

packages/
  runtime-client/          # reusable Runtime API client
  runtime-contracts/
  platform-contracts/
  ...

services/
  runtime/
  coordinator/
  gateway/
```

The previous `packages/vscode-extension` work is treated as prototype/history. Do not continue product design by adding chat as another dashboard section under that package. Start the product client fresh around chat.

## Product rule

> Chat is the product entry point. Do not add dashboard or Mission Control surfaces until a later chat-driven milestone explicitly designs them.

The first successful user action should be asking Datacore for help in VS Code. Task status, worker visibility, timeline/evidence, memory, code changes, and governance are future chat-linked capabilities, not Milestone 0 surfaces.

## Directory layout

| Folder | Purpose |
| --- | --- |
| `design/` | Long-term client architecture, product UX, roadmap, and Datacore-native differentiators |
| `instructions/` | Developer handoff docs for fresh implementation milestones |
| `messages/` | Copy/paste-ready implementation, report, and audit prompts for each milestone |
| `previews/` | Design-stage UI preview prototypes used to prove direction before implementation |
| `research/` | Source-backed comparator research and non-binding evidence for client/context decisions; keep each external project in its own subfolder |
| `reports/` | Audit-grade implementation reports after milestones land |

## Active read order

Before implementing the VS Code client, read:

1. `design/product-architecture.md`
2. `design/ui-ux-design-and-implementation.md`
3. `design/roadmap.md`
4. current milestone preview under `previews/`, if the milestone changes UI
5. current milestone doc under `instructions/`
6. current milestone message under `messages/`, if using worker handoff
7. previous milestone report under `reports/`, if one exists

## Historical docs

Historical prototype docs remain under:

```text
docs/product/vscode-extension/
```

Use them only as reference evidence for what was tried. They are not the active roadmap.

## Report location rule

New reports for the fresh client go under:

```text
docs/product/vscode-client/reports/
```

Use:

```text
docs/product/vscode-client/reports/milestone-<number>-implementation-report.md
```
