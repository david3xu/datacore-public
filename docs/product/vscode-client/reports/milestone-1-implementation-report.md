# Datacore VS Code Client Milestone 1 Implementation Report

Last updated: 2026-06-25

## 1. Accepted preview

This milestone implements the chat UI direction accepted in:

```text
docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md
```

The preview gate (one chat panel; no dashboard, board, or Mission Control navigation) was the binding UI direction, and the implementation stays within it.

## 2. Whether implementation matches the preview

The implementation matches the accepted preview: a single chat panel with a three-line header (Runtime, Project, Identity), a context chip row, a transcript, and a prompt box. No second panel, board, dashboard, timeline, or Mission Control navigation was added.

The items below are deliberate, documented divergences from the preview's illustrative text and from the instruction doc's *suggested* shapes. None of them change the UI direction.

1. **Task `source` is the resolved Runtime identity, not the literal `vscode-client`.** The instruction doc suggested `source: vscode-client`. The Runtime enforces that an event/task `source` equals the authenticated agent id, so a literal `vscode-client` source is rejected. The client therefore sends `source = effective_agent_id` (from `GET /api/v1/auth/resolve`, falling back to `authenticated_agent_id`) and preserves the VS Code Chat origin as `context.metadata.origin = "vscode-chat"` (with `context.metadata.client` alongside it). This keeps the origin honest without fighting Runtime authorization.
2. **The client-generated task id uses a UUID suffix.** The preview showed an illustrative sequential id (`dc-vscode-20260624-001`). The implementation generates `dc-vscode-<uuid>` so ids are collision-safe without a Runtime round-trip. The `dc-vscode-` prefix is unchanged.
3. **The reachable state is shown as two honest transcript lines.** The preview's "Runtime ready" mock combined readiness with the no-chat-contract notice. The implementation appends a Runtime-connection status line (readiness and identity), then a separate Runtime-status line stating that no chat-response contract exists. Same meaning, clearer separation.
4. **The created-request line includes the event id.** The transcript reports `task_id=<id> (event_id=<id>)` so the recorded work is findable in the Runtime event log, matching the instruction doc requirement to show the task id or event id.
5. **Header status is event-driven, not continuous.** The header reflects live Runtime status after an explicit probe: when the view first opens, when configuration changes, and on each prompt submission. Editor and selection changes only re-render the context chips; they do not probe. There are no refresh timers and no hidden polling, consistent with the milestone boundaries. HTTP calls do use a bounded request timeout so a missing Runtime cannot freeze the chat view.

A build-system change was also required as an enabling mechanism (not a product surface); see section 7.

## 3. Runtime surfaces used

All Runtime access goes through published HTTP paths re-exported from `packages/runtime-contracts`; the client imports the path constants and never hardcodes route strings.

1. `GET /health` (unauthenticated) — liveness. A non-OK result is treated as unreachable.
2. `GET /ready` (unauthenticated) — readiness. The HTTP status is always 200; readiness is read from the JSON body `status` field (`ok` means ready, anything else means degraded).
3. `GET /api/v1/auth/resolve` (authenticated) — identity. Called only when a token is configured. The resolved `effective_agent_id` (or `authenticated_agent_id`) is shown in the header and used as the task `source`.
4. `POST /api/v1/tasks` (authenticated) — the task-backed request fallback (section 4).

The two infrastructure paths were added to the shared contracts as named constants so they are not spelled inline in the client:

```text
packages/runtime-contracts/src/runtime-http-paths.ts
  RUNTIME_HEALTH_PATH = "/health"
  RUNTIME_READY_PATH  = "/ready"
```

No MCP, Coordinator, or Gateway endpoints are called. No `/chat`, `/conversation`, or streaming endpoint is invented. There are no imports from `services/runtime/src`.

## 4. Whether task-backed fallback was implemented

Yes. Because the current product exposes no chat-response contract, a submitted prompt (when the Runtime is reachable and a token resolves) is recorded as an inspectable Runtime task through `POST /api/v1/tasks`. The request body is built in one canonical place:

```text
clients/vscode-extension/src/runtime/chat-request.ts
```

Body fields:

1. `project`: the configured `datacore.project` (the fallback is refused with a clear message when the project is empty).
2. `source`: the resolved Runtime agent id (see section 2).
3. `summary`: a whitespace-collapsed, length-bounded summary derived from the prompt.
4. `task_id`: a collision-safe client-generated id (`dc-vscode-<uuid>`).
5. `task_type`: `chat_request`.
6. `context.metadata`: `origin = vscode-chat`, `client`, and workspace / active-file / selection **labels** only.

Selected file contents are never sent — metadata labels only, per the milestone instruction. On success the transcript shows the task id and the returned event id.

## 5. Exact prompt-submission behavior

Submission is asynchronous and follows the required order:

1. Trim the prompt; an empty prompt shows a warning and stops.
2. Append the user's prompt to the transcript (`user`) and render.
3. Probe the Runtime (`probeConnection`): health, then readiness, then identity (identity only when a token is set). Store the result.
4. Append a Runtime-connection status line (`runtime-status`) describing reachability, readiness, and identity.
5. If the Runtime is not reachable, render and stop (no answer is fabricated).
6. If reachable: because no chat-response contract is available, append an honest `runtime-status` line that chat responses are not yet available.
7. Attempt the task-backed fallback and append a `task-status` line:
   - no token: explain that a token is required;
   - unauthorized: explain that the token was rejected;
   - identity error: explain that the identity check failed;
   - missing project: explain that `datacore.project` must be set;
   - reachable and resolved: `POST /api/v1/tasks`, then report the created `task_id` and `event_id` (or a clear failure / unreachable message).
8. Render.

No step silently early-returns; every branch appends a visible status line.

## 6. User-visible states

The header and transcript are readable in each required state:

1. **Not configured** (empty `datacore.runtimeUrl`): header `Runtime: Not configured`; status explains to set `datacore.runtimeUrl`. This state is reachable by clearing the setting, since the packaged default is `http://localhost:43123`.
2. **Invalid URL**: header `Runtime: Invalid URL`; status names the invalid value.
3. **Unreachable / disconnected**: header `Runtime: Disconnected`; status explains that the Runtime could not be reached and to check that Datacore is running.
4. **Health OK, readiness degraded**: header `Runtime: Degraded`; status notes a reachable-but-degraded readiness state.
5. **Ready**: header `Runtime: Ready`; status confirms readiness.
6. **Token missing**: header `Identity: No token configured`.
7. **Token accepted / identity resolved**: header `Identity: Authenticated as <agent id>`.
8. **Token rejected / unauthorized**: header `Identity: Unauthorized`; status explains to update `datacore.runtimeToken`.
9. **No chat contract**: an honest transcript status that chat responses are not available in this version.
10. **Prompt saved as a Runtime request**: a `task-status` line with the created `task_id` and `event_id`.

The transcript distinguishes four entry kinds with distinct labels: user (`You`), local client status (`Datacore - client`), Runtime connection status (`Datacore - runtime`), and Runtime-created request status (`Datacore - request`). A Runtime task is never labelled as an assistant answer.

## 7. Source layout changes

The Milestone 0 structure was kept and extended narrowly. New and changed files:

```text
clients/vscode-extension/src/
  extension.ts                      (changed: config change re-probes; editor/selection only re-render)
  chat/
    chat-state.ts                   (changed: entry kinds + header state shape)
    chat-panel.ts                   (changed: per-kind labels, three-line header, honest empty state)
    chat-controller.ts              (changed: async probe-then-fallback submission)
  runtime/
    runtime-connection.ts           (new: result/outcome types)
    runtime-http.ts                 (new: bounded fetch, typed outcomes, Authorization header)
    chat-request.ts                 (new: canonical task-request shape)
    runtime-client-adapter.ts       (changed: probeConnection + createChatRequestTask)
    runtime-capabilities.ts         (changed: chat-contract flag + header headlines)
  shared/
    config.ts                       (changed: added readRuntimeToken)

packages/runtime-contracts/src/runtime-http-paths.ts   (changed: added RUNTIME_HEALTH_PATH, RUNTIME_READY_PATH)
clients/vscode-extension/package.json                  (changed: added @datacore/runtime-contracts dependency; bundler build scripts)
clients/vscode-extension/tsconfig.json                 (changed: bundler resolution, noEmit)
clients/vscode-extension/README.md                     (changed: current milestone updated to Milestone 1)
```

**Build-system change (enabling mechanism).** The client imports the shared `packages/runtime-contracts`, which ships TypeScript sources only. A plain `tsc` emit would leave a runtime `require("@datacore/runtime-contracts/...")` that the VS Code Node host cannot resolve. The `compile` and `watch` scripts now bundle the extension with `bun build` (`--target=node --format=cjs --external=vscode --outdir out`), which inlines the contract constants into `out/extension.js` and keeps only `vscode` (host-provided) and Node built-ins external. `tsconfig.json` switched to `module: preserve` with `moduleResolution: bundler`, `allowImportingTsExtensions`, and `noEmit`, so `tsc` type-checks against the shared sources while `bun build` produces the artifact. No new runtime dependency was added beyond the workspace contracts package.

## 8. Validation results

```text
cd clients/vscode-extension && bun run check          -> PASS (tsc --noEmit, exit 0, no diagnostics)
cd clients/vscode-extension && rm -rf out && bun run compile
                                                      -> PASS (bun build; out/extension.js + out/extension.js.map)
./scripts/check-docs.sh                               -> check-docs: OK
```

Bundle spot-check of `out/extension.js`: `activate` and `deactivate` are exported; `require("vscode")` and `require("node:crypto")` are the only external requires; the shared contracts module is inlined (no `require` of `@datacore/runtime-contracts`); the auth-resolve and tasks paths resolve from the single `/api/v1` prefix; `/health` and `/ready` are inlined.

No tests were added: the new behavior is HTTP and webview wiring that cannot run without a live Runtime or VS Code UI automation, both excluded by the milestone. Manual validation is the F5 checklist in section 9.

## 9. Manual F5 status

A manual Extension Development Host (F5) pass was performed in VS Code, and the headless render verification below corroborates it. The manual GUI pass confirmed:

1. The Extension Development Host launched from `clients/vscode-extension`.
2. Datacore Chat opened.
3. Chat is the visible product surface.
4. No dashboard or Mission Control surface appeared.
5. The disconnected Runtime state rendered correctly.
6. A submitted prompt did not fabricate an assistant answer.

Supporting headless verification (rendered from the real controller, panel, header, config, and context code, with an injected adapter): the built `out/extension.js` activates and registers exactly one webview view provider (`datacore.chatView`), the two chat commands (`datacore.openChat`, `datacore.askDatacore`), and the configuration, active-editor, and selection watchers; the manifest contributes only the `datacore` activity-bar container, the single chat webview, and those two commands, with no menu contributions (checklist items 1 and 2). Every required state was rendered and asserted: not configured, invalid URL, disconnected, ready, degraded, token missing, unauthorized, resolved identity (with a sentinel token value confirmed absent from the rendered HTML), the no-chat-contract notice, and the task-created line `task_id=... (event_id=...)` shown as a distinct `task-status` entry, visually separate from user and runtime entries. Prompt submission never produces an assistant-answer entry, and when the Runtime is unreachable, submission stops after the connection status with no task line.

Fixes made during the pass: none. No acceptance defect was found.

Remaining limitations (honest):

1. The live Runtime ready/degraded state still needs a running Runtime. During the manual pass no Runtime was reachable, so only the disconnected path was exercised on screen; the ready and degraded headlines were confirmed from the rendered HTML rather than against a live Runtime.
2. Valid-token task creation still needs a valid token and a configured `datacore.project`. The actual `POST /api/v1/tasks` network round-trip was not performed end to end; the controller-to-adapter-to-UI behavior for the created, unauthorized, missing-project, and unreachable outcomes was exercised with the real controller and an injected adapter, and the adapter live HTTP path remains to be confirmed against a running Runtime.

## 10. Audit grep results

Run over `clients/vscode-extension/src`:

```text
(1) services/runtime/src|child_process|exec(|spawn(|execSync|spawnSync          -> no matches
(2) mcp|coordinator|gateway|worker.?supervisor                                  -> no matches
(3) Mission Control|dashboard|worker board|task board|timeline|evidence|code-change -> no matches
(4) apply|reject|stage|unstage|revert|discard|checkout|merge|worktree           -> 3 matches, all benign
(5) setInterval|startAutoRefresh|scheduleRefresh|poll                           -> no matches
```

The only category-4 matches are the English word "rejected" inside user-facing status strings (the configured token was rejected; the Runtime rejected the task). They are not version-control or code-change operations. No `apply`, `stage`, `revert`, `checkout`, `merge`, or `worktree` behavior exists in the client.

## 11. Confirmation: no dashboard or Mission Control features

No Mission Control, dashboard, task board, worker board, timeline/evidence panel, code-change UI, or Plan/Agent mode selector was added. There is no automatic code editing and no apply/reject/stage/revert/merge behavior. There is no hidden polling or refresh timer: status refreshes only on view render, on configuration change, and on prompt submission. The only timer is a bounded HTTP request timeout. The client contains only chat-related surfaces and talks only to published Runtime HTTP contracts.
