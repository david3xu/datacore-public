# Datacore VS Code Client Product Architecture

Last updated: 2026-06-25

## Scope

This document describes the **current active VS Code client** in this repository. The cleanroom branch target may rename the client to `clients/vscode/extension/` and may replace current shared `packages/*` consumption with top-level `contracts/` and `sdks/`; that target is owned by `docs/architecture/product-led-cleanroom-branch-plan.md` and ADR 0024.

## Decision

The Datacore VS Code product should be implemented as a front-door client:

```text
clients/vscode-extension/
```

It should not live under `packages/`, because it is not a reusable library. In the current repository, shared contracts and reusable client code still live in `packages/`; in the cleanroom target, contract and SDK surfaces move toward top-level `contracts/` and `sdks/`.

## Fresh-developer context

Assume a new developer knows nothing about Datacore.

Datacore is a local-first AI software lifecycle product. The Runtime is the source of truth for memory, tasks, lifecycle state, audit events, and search. The VS Code client is only a front door into that Runtime; it is not the Runtime, not a worker, and not a dashboard.

For the VS Code client, the first mental model is simple:

1. User opens Datacore in VS Code.
2. User lands in Chat.
3. User asks a question or describes work.
4. The client shows honest Runtime connection state.
5. If a supported Runtime contract exists, the prompt can become inspectable Runtime work.
6. If a supported contract does not exist, the client says so instead of inventing behavior.

Do not assume Datacore already has a live assistant chat API. Do not infer product surfaces from the historical package prototype.

## Target repo shape

```text
clients/
  vscode-extension/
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
        vscode-uri.ts
        errors.ts
    media/
    tests/

packages/
  runtime-client/
  runtime-contracts/
  platform-contracts/
```

## Product surfaces

| Surface | Product role | Source ownership |
| --- | --- | --- |
| Chat | Primary UX: ask Datacore for help, continue a thread, attach context | `clients/vscode-extension/src/chat/` |
| Runtime adapter | Client-local adapter over shared Runtime contracts/client | `clients/vscode-extension/src/runtime/` |
| Shared helpers | VS Code-safe helpers only | `clients/vscode-extension/src/shared/` |

Do not create Mission Control, dashboard sections, or visibility boards in Milestone 0 or Milestone 1. Chat is not a dashboard section, and the fresh client must not recreate the package prototype's dashboard-first shape.

## Datacore-native UX

The client should use familiar IDE-chat patterns, then improve on them with Datacore-specific workflow state:

| Familiar IDE-chat pattern | Datacore improvement |
| --- | --- |
| Type a prompt and press Enter | Prompt can become a Runtime-visible request/task |
| Attach selected code/current file | Context is recorded honestly and can be linked to evidence |
| Follow-up transcript | Follow-ups can reference task lifecycle and prior evidence |
| Chat/Plan/Agent modes | Modes map to Runtime permissions and audit trails |
| Apply/edit actions | Future edit actions require explicit approval and evidence |

The first version may be a shell instead of a live streaming assistant, but it must not include dashboard features with a prompt bolted on.

## Runtime boundaries

Allowed:

1. Runtime health/readiness and capability discovery.
2. Published Runtime HTTP contracts.
3. Shared `packages/runtime-client` APIs when they are stable enough for product use.
4. Read-only task/event/evidence/search surfaces.
5. A published chat/conversation contract if it exists.

Forbidden:

1. Direct imports from `services/runtime/src`.
2. Direct calls to Coordinator, Gateway, worker supervisors, or MCP.
3. Shell execution to simulate product behavior.
4. Hidden polling/timers; a future milestone may allow visible, task-scoped updates only if the design explicitly permits them.
5. Apply/reject/stage/revert/merge behavior before a designed edit/permission milestone and Runtime permission contract.

## Migration stance

`packages/vscode-extension` is a prototype surface. Future implementation should:

1. create `clients/vscode-extension` fresh
2. include only chat-related features in the first milestone
3. migrate useful code from `packages/vscode-extension` only after a chat-driven milestone explicitly needs it

Do not keep extending `packages/vscode-extension` as the canonical product.
