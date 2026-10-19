# Datacore VS Code Client Milestone 0 Implementation Report

Last updated: 2026-06-24

## 1. Summary

Milestone 0 created a fresh chat-only VS Code client under:

```text
clients/vscode-extension/
```

This intentionally does not extend the historical `packages/vscode-extension` dashboard prototype.

## 2. Source layout

```text
clients/vscode-extension/
  README.md
  package.json
  tsconfig.json
  media/datacore.svg
  src/
    extension.ts
    chat/
      chat-context.ts
      chat-controller.ts
      chat-messages.ts
      chat-panel.ts
      chat-state.ts
    commands/
      ask-datacore.ts
      open-chat.ts
    runtime/
      runtime-capabilities.ts
      runtime-client-adapter.ts
    shared/
      config.ts
      errors.ts
      escape.ts
```

No `mission-control/`, dashboard, worker-board, timeline/evidence, or code-change source tree exists in the fresh client.

## 3. Chat-first UX

The activity-bar view is `datacore.chatView` named **Chat**. The UI includes:

1. **Datacore Chat** title
2. prompt input
3. Enter-to-send
4. Ask Datacore button
5. transcript area
6. workspace/current-file/selection context chips
7. Runtime URL, project, and credential status labels

Prompt submission is local-only in Milestone 0. It records the user prompt in the in-memory transcript and returns an honest status message:

> Chat shell ready. Runtime-backed request handling is scheduled for the next milestone.

## 4. Commands and activity bar

Commands added:

1. `datacore.openChat` — focuses the Datacore Chat view.
2. `datacore.askDatacore` — opens the Chat view, prompts with a VS Code input box, and appends the prompt to the transcript.

No Mission Control command was added.

## 5. Runtime boundary status

Milestone 0 does not call Runtime. It only reads local VS Code settings:

1. `datacore.runtimeUrl`
2. `datacore.runtimeToken` presence only
3. `datacore.project`

The token value is not rendered. Only "Token configured" or "No token configured" is shown.

## 6. Why `clients/vscode-extension`

The VS Code extension is a user-facing front-door app, not a reusable shared package. The canonical client now lives under `clients/vscode-extension`; reusable Runtime clients/contracts remain under `packages/`.

The historical `packages/vscode-extension` work remains prototype/history and was not extended.

## 7. Validation

Commands run:

```bash
cd clients/vscode-extension && bun run check
cd clients/vscode-extension && rm -rf out && bun run compile
./scripts/check-docs.sh
```

Results:

1. `bun run check` passed.
2. clean `bun run compile` passed.
3. `check-docs: OK`.

`bun run install:workspace` initially failed because adding `clients/*` changes the frozen lockfile. Because this milestone intentionally adds a new workspace root, `bun run install:workspace:update` was run and updated `bun.lock`.

## 8. Audit greps

Run over `clients/vscode-extension/src`:

```bash
grep -rnE "services/runtime/src|child_process|exec\(|spawn\(|execSync|spawnSync" src || true
grep -rnE "mcp|coordinator|gateway|worker.?supervisor" src || true
grep -rnE "apply|reject|stage|unstage|revert|discard|checkout|merge|worktree" src || true
grep -rnE "setInterval|startAutoRefresh|scheduleRefresh|poll" src || true
```

All returned no matches.

Additional source grep:

```bash
rg "Mission Control|dashboard|worker board|timeline|evidence|code-change|code changes" clients/vscode-extension/src
```

Returned no matches.

## 9. Manual F5 status

Manual F5 is pending. Expected checklist:

1. Open `clients/vscode-extension` in VS Code.
2. Press F5.
3. Confirm the Datacore activity-bar view opens **Chat**.
4. Confirm prompt submission with Enter adds the user entry and honest shell status.
5. Confirm workspace/file/selection context chips update.
6. Confirm no Mission Control/dashboard UI appears.

## 10. Features intentionally not implemented

1. Runtime prompt submission
2. live assistant response
3. task creation
4. memory search
5. Mission Control/dashboard
6. worker board
7. timeline/evidence
8. code changes/conflicts
9. apply/reject/edit controls
10. direct MCP/Coordinator/Gateway calls
11. shell execution
12. hidden polling/timers

## 11. Confirmation on previous wrong features

The fresh client includes only chat-related shell features. The previously built dashboard/Mission Control ideas were not copied into the new client source.
