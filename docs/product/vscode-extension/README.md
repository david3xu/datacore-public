# Datacore for VS Code Documentation Directory

Last updated: 2026-06-24

> Superseded: this directory documents the historical `packages/vscode-extension` prototype. Active VS Code client design now lives under `docs/product/vscode-client/`, with the product target `clients/vscode-extension/`. Do not continue product planning from this directory.

## Purpose

This directory preserves prototype product, design, implementation-instruction, and implementation-report documents for the package-based Datacore VS Code extension attempt.

Development must follow:

> roadmap -> milestone design -> implementation -> validation -> implementation report

## Directory layout

| Folder | Purpose | Examples |
| --- | --- | --- |
| `design/` | Product direction, roadmap, UX models, audit rules, and conflict design | `roadmap.md`, `chat-mvp.md`, `worker-visibility.md`, `change-visibility-and-conflicts.md`, `audit-and-drift-checklist.md` |
| `instructions/` | Developer handoff docs for implementation milestones | `implementation-kickoff.md`, `milestone-2-task-status-instructions.md`, `milestone-3-task-list-detail-instructions.md`, `milestone-4-worker-visibility-instructions.md`, `milestone-5-timeline-evidence-instructions.md`, `milestone-5.1-source-architecture-refactor-instructions.md`, `milestone-5.5-code-change-visibility-instructions.md`, `milestone-6-chat-mvp-instructions.md` |
| `reports/` | Audit-grade implementation reports after each milestone lands | `milestone-2-implementation-report.md`, `milestone-3-implementation-report.md`, `milestone-4-implementation-report.md`, `milestone-5-implementation-report.md`, `milestone-5.1-implementation-report.md`, `milestone-5.5-implementation-report.md`, `milestone-6-implementation-report.md` |

## Report location rule

All implementation reports must go under:

```text
docs/product/vscode-extension/reports/
```

Use this naming pattern:

```text
docs/product/vscode-extension/reports/milestone-<number>-implementation-report.md
```

For Milestone 3, the required report path is:

```text
docs/product/vscode-extension/reports/milestone-3-implementation-report.md
```

For Milestone 4, the required report path is:

```text
docs/product/vscode-extension/reports/milestone-4-implementation-report.md
```

For Milestone 5, the required report path is:

```text
docs/product/vscode-extension/reports/milestone-5-implementation-report.md
```

For Milestone 5.1, the required report path is:

```text
docs/product/vscode-extension/reports/milestone-5.1-implementation-report.md
```

For Milestone 5.5, the required report path is:

```text
docs/product/vscode-extension/reports/milestone-5.5-implementation-report.md
```

For Milestone 6, the required report path is:

```text
docs/product/vscode-extension/reports/milestone-6-implementation-report.md
```

Implementation reports are audit/evidence artifacts. Do not add them to `docs/documentation-map.md` unless they become active authority docs.

## Read order for developers

Before implementing an extension milestone, read:

1. `design/roadmap.md`
2. `design/chat-mvp.md` for chat-first work
3. `design/audit-and-drift-checklist.md`
4. the current milestone doc under `instructions/`
5. the previous milestone report under `reports/`, if one exists
6. any design doc named by the milestone instruction

If implementation discovers a missing design decision, update the relevant design or instruction doc first, then implement.
