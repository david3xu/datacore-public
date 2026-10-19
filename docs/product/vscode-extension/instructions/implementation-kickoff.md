# Datacore for VS Code Implementation Kickoff

Last updated: 2026-06-24

## Purpose

This is the first implementation handoff for making Datacore available as a VS Code extension.

The first goal is not to build the full Datacore product UI. The first goal is:

> Ship a small VS Code extension shell that opens, connects to Datacore Runtime, and shows clear status.

This proves the product surface before adding task, worker, memory, review, Gateway, or Rust-specific features.

## First implementation milestone

Build **Datacore for VS Code Milestone 1: Extension shell + Runtime status**.

User outcome:

1. User installs/runs the extension locally in VS Code.
2. User sees a Datacore activity-bar entry.
3. User opens a Datacore dashboard.
4. User configures Runtime URL and token.
5. User sees Runtime state:
   - not configured
   - disconnected
   - connected
   - unhealthy
6. User gets a clear error when Runtime is missing, unhealthy, or auth fails.

## Recommended location

Create the extension under:

```text
packages/vscode-extension/
```

Reason:

- root `package.json` already includes `packages/*` as a Bun workspace
- this avoids adding a new top-level workspace family for the first milestone
- the extension can still be packaged/published later as a VS Code extension

Do not put extension source under `services/`. Runtime, Coordinator, and Gateway remain backend services.

## Required files for milestone 1

Suggested initial shape:

```text
packages/vscode-extension/
  package.json
  tsconfig.json
  src/
    extension.ts
    datacore-client.ts
    status.ts
    dashboard-webview.ts
  README.md
```

Keep this small. Do not add a large frontend framework in milestone 1 unless there is a clear reason.

## Extension behavior

### Commands

Register these commands:

```text
Datacore: Open Dashboard
Datacore: Show Status
Datacore: Connect to Runtime
```

### Settings

Add VS Code settings:

```text
datacore.runtimeUrl
datacore.runtimeToken
```

Default Runtime URL should match Datacore's locked default:

```text
http://localhost:43123
```

Do not hardcode a real token.

### Runtime checks

The extension should call:

```text
GET /health
GET /ready
```

Use those responses to show status. If auth is required for a checked endpoint, include the configured token using the same header convention as existing Runtime docs/client code.

### Dashboard

The first dashboard should show only:

- product name: Datacore
- Runtime URL
- connection state
- health state
- readiness state
- last checked time
- clear next action when disconnected or not configured

Do not add task lists, worker boards, memory search, or Gateway panels yet.

## Contract-first implementation rules

The extension must be Rust-ready from the start:

1. Put all Runtime HTTP calls behind `src/datacore-client.ts`.
2. Do not import Runtime service internals from `services/runtime/src`.
3. Do not copy backend-only TypeScript types into extension UI code.
4. Treat HTTP/MCP/event/evidence contracts as product boundaries.
5. Keep UI behavior based on product responses, not on whether the backend is TypeScript or future Rust.
6. Keep errors user-facing and actionable.

Milestone 1 can use narrow local types for `/health` and `/ready`, but they must be isolated in the client module so they can later be replaced with generated contract types.

## Code quality requirements

The first extension should be boring and reliable.

Required:

- TypeScript strict mode.
- No broad `any` usage.
- No silent catch blocks.
- No token logging.
- No backend service logic in the extension.
- No direct shell script execution in milestone 1.
- Clean activation/deactivation behavior.
- All commands registered and disposed correctly.
- User-facing errors through VS Code notifications or dashboard state.

Allowed:

- simple HTML webview
- VS Code TreeView or WebviewView
- minimal local types for health/readiness responses

Avoid for milestone 1:

- React/Vue/Svelte
- bundler complexity unless required
- custom protocol bridges
- worker orchestration UI
- MCP client implementation
- Gateway/provider configuration
- Rust components

## Validation commands

After adding the package, run from repo root:

```bash
bun run install:workspace
```

Then run package-local checks from the extension package:

```bash
cd packages/vscode-extension && bun run check
```

The package should expose at least:

```json
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "check": "bun run typecheck"
  }
}
```

If the implementation changes docs or the documentation map, also run:

```bash
./scripts/check-docs.sh
```

Do not add new lint/test tooling unless the extension actually needs it.

## Definition of done

Milestone 1 is done when:

1. `packages/vscode-extension` exists and is part of the Bun workspace.
2. Extension runs in VS Code extension host.
3. Datacore activity-bar entry or command surface is visible.
4. Dashboard opens.
5. Runtime URL/token settings exist.
6. Dashboard shows not-configured/disconnected/connected/unhealthy states.
7. `/health` and `/ready` are checked through a single Datacore client module.
8. No backend internals are imported.
9. `cd packages/vscode-extension && bun run check` passes.
10. Existing repo docs guard passes if docs were touched.

## Explicit non-goals

Do not implement these in milestone 1:

- task creation
- task list
- worker board
- timeline/evidence panel
- memory search
- review/rework workflow
- Gateway governance UI
- LiteLLM integration
- Rust Gateway prototype
- local Runtime start/stop buttons
- marketplace packaging

Those come after the extension shell and Runtime status are proven.

## Next milestone after this

After milestone 1, the next milestone should be:

> Create a task from the current file or selection and show that task's Runtime-backed status.

That should become milestone 2 only after the extension shell and Runtime connection are stable.
