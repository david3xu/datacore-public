# Datacore for VS Code Positioning

Last updated: 2026-06-24

## Purpose

This note captures the product direction for turning Datacore from a backend-heavy local platform into a user-facing VS Code product.

The target is not a Continue integration. The target is a standalone VS Code extension that competes in the same user category while using Datacore's own product strengths: persistent memory, task lifecycle, multi-agent coordination, evidence, and governance.

## Product name and brand

Use **Datacore** as the standalone brand.

Recommended public names:

| Surface | Name |
| --- | --- |
| Product | Datacore |
| VS Code extension | Datacore for VS Code |
| MCP-focused surface | Datacore MCP |
| Future third-party connector | Datacore for `<tool>` |

Avoid names such as "Continue Datacore" because they make Datacore sound like a plugin or sub-brand of Continue. If Datacore later supports Continue, describe that as an integration, not as the product identity.

## Marketplace positioning

Recommended extension title:

> Datacore - AI coding workspace with memory and workflow

Recommended short description:

> Local-first AI coding workspace for persistent memory, task lifecycle, review, and multi-agent coordination.

Recommended one-line promise:

> Your AI coding team remembers, coordinates, and proves work.

## Competitive framing

Datacore should not compete by cloning a chat panel or code-completion surface first. Its stronger position is to make AI coding work durable and coordinated.

| Common AI coding extension | Datacore direction |
| --- | --- |
| Single assistant chat | AI coding workspace |
| Context-window memory | Durable Runtime memory |
| Prompt-driven agent tasks | Runtime-backed task lifecycle |
| One agent session | Multi-agent implementation, review, and rework |
| Local config and model choice | Gateway-governed model egress |
| Informal history | Audit trail and evidence gates |

The public claim should be careful:

> Continue is a polished coding-agent UI today. Datacore's opportunity is to become a more powerful AI coding workspace by adding durable memory, workflow truth, multi-agent coordination, and governance.

## Product shape

Datacore for VS Code should be a friendly shell around the existing Datacore backend, not a place where core Datacore logic moves.

```text
User
  -> Datacore for VS Code
  -> Datacore Runtime HTTP + MCP
  -> Coordinator
  -> Worker agents
  -> Gateway
  -> upstream model provider
```

Runtime remains the system of record. Coordinator moves work. Gateway governs model egress. The VS Code extension provides installation, visibility, workflow control, and a developer-friendly UX.

## MVP extension

The first extension should focus on making Datacore installable, visible, and controllable without requiring users to understand MCP or run scripts manually.

| Area | MVP capability |
| --- | --- |
| Setup | Start or connect to local Datacore Runtime |
| Status | Show Runtime, Coordinator, worker, and Gateway health |
| Dashboard | Open a Datacore dashboard inside VS Code |
| Tasks | Create a task from the current file, selection, or prompt |
| Lifecycle | Show implementation, review, rework, blocked, and closed states |
| Memory | Search Runtime memory, facts, lessons, and prior decisions |
| Evidence | Display task evidence, audit entries, and blockers |
| Workers | Show available worker profiles and current assignments |
| Settings | Configure Runtime URL, tokens, worker profiles, and Gateway/provider settings |

Suggested first commands:

```text
Datacore: Start Local Runtime
Datacore: Open Dashboard
Datacore: Create Task from Selection
Datacore: Search Memory
Datacore: Show Workers
Datacore: Show Product Health
```

## Boundary rules

- Keep Datacore product logic in Runtime, Coordinator, Gateway, and shared packages.
- Use the VS Code extension as a UI/control surface over existing Runtime HTTP and MCP APIs.
- Do not require users to know the internal Runtime/Coordinator/Gateway split.
- Do not lead with Gateway. For end users, lead with memory, tasks, workflow, and confidence.
- Do not position Datacore as a plugin for another AI coding extension.
- Do not claim the full platform is production-ready until the compatibility and cutover gates in `plan.md` say so.

## Near-term product narrative

Datacore is a local-first AI coding workspace for developers who want AI work to persist beyond a chat session.

The first user experience should be:

1. Install **Datacore for VS Code**.
2. Start or connect to a local Datacore Runtime.
3. Create tasks from code, selections, or natural-language goals.
4. Let Datacore track memory, lifecycle state, evidence, review, and rework.
5. Use the dashboard to see what happened, what is blocked, and what the AI team remembers.

The long-term product promise is not "another AI chat panel." It is:

> An AI coding workspace where agents remember, coordinate, review, and prove their work.
