# Product-Led Cleanroom Branch Plan

Last updated: 2026-06-25

## Purpose

This document defines the high-level plan for a fresh Datacore branch that uses the Rust migration as a chance to refactor the product architecture.

The branch should not be a blank repo and should not copy the whole current staging-shell mess. It should be a clean product-led branch: keep product truth, stable contracts, and the chat-first VS Code direction; rebuild or migrate backend implementation behind those contracts step by step.

The guiding principle is:

> Start from the user-facing chat product, define stable contracts, then rebuild internals behind those contracts.

## Branch intent

Recommended branch name:

```bash
git switch -c product-cleanroom-rust-core
```

The branch should answer:

> If Datacore were designed today from the VS Code chat product backward, what is the smallest clean architecture that can grow into a Rust-core product?

This is a **product-led refactor branch**, not a big-bang Rust rewrite.

## UI/UX migration rule

The clean branch should not rebuild generic AI chat UI from scratch. Treat normal coding-assistant behavior as baseline parity, and use VS Code/platform primitives wherever they fit:

| Baseline need | Preferred reuse |
| --- | --- |
| chat entrypoint | VS Code Chat API if suitable, otherwise a focused WebviewView |
| command and status entrypoints | VS Code commands, status bar, and view contributions |
| current file and selected text context | VS Code editor/workspace APIs |
| settings and credentials | VS Code configuration and SecretStorage |
| markdown and code rendering | standard markdown and syntax-highlighting libraries |
| diff preview and safe edits | VS Code diff editor and WorkspaceEdit |
| live-feeling progress | explicit refresh/event updates first; visible task-scoped updates only after the milestone permits them; stream events after the contract exists |

Custom UI effort should go to Datacore-native behavior: linked Runtime tasks, live worker state, evidence summaries, blockers, approvals, and safe autonomous-work visibility. The detailed UX authority is `docs/product/vscode-client/design/ui-ux-design-and-implementation.md`.

This changes migration scope: migrate or write only the code needed for Datacore's product model, not commodity chat infrastructure that VS Code or mature libraries already provide.

## Pre-seed decision gate

Do not move code into the cleanroom branch until an accepted ADR records the branch's binding decisions. The existing repo already has ADRs, so the cleanroom ADR should continue the current sequence, for example:

```text
docs/decisions/0024-product-led-rust-core-cleanroom.md
```

That ADR must decide:

1. front-door hierarchy: VS Code Chat as first-party product UI, Claude Desktop / Claude Code / MCP as integration and operator surfaces, or another explicit hierarchy
2. Runtime language sequence: TypeScript Runtime for the seed, Rust crates first, Rust Runtime service only after contracts stabilize
3. TypeScript-to-Rust integration mechanism: validation-only at seed, then an explicit sidecar/CLI/NAPI/WASM choice before Rust is in the product path
4. contract provenance: seeded contracts are extracted from or verified against the Runtime used by the first product loop
5. ADR lineage: existing ADRs are triaged as binding, superseded, or historical; numbering is not reset
6. branch form: a new branch in this repo, not a new repo, unless that decision is explicitly changed
7. roadmap relationship: this plan is reconciled with `docs/architecture/rust-ready-migration-roadmap.md` so the branch has one authoritative Rust sequencing story

## Product-level component boundary

The clean branch should keep the product boundary simple: the user starts in VS Code Chat for the first-party product loop, MCP front doors remain the integration/operator path, contracts sit between user-facing product code and backend services, and Rust core crates stay behind service boundaries.

```mermaid
flowchart LR
    User[Developer]
    VSCode[VS Code Datacore Chat<br/>clients/vscode]
    MCPFrontDoor[Claude Desktop / Claude Code<br/>MCP front door]
    SDK[TypeScript SDK<br/>sdks/typescript]
    Contracts[Product Contracts<br/>contracts/http + contracts/mcp + contracts/events + contracts/schemas]
    Runtime[Runtime Service<br/>services/runtime<br/>TypeScript seed; Rust target after contract stability]
    Coordinator[Coordinator Service<br/>services/coordinator<br/>deferred seed]
    Worker[Worker / Agent]
    Gateway[Gateway Service<br/>services/gateway<br/>deferred seed]
    RustCore[Rust Core Crates<br/>crates/domain + context first]
    Providers[Model Providers]
    Validation[Product Validation<br/>validation/*]

    User --> VSCode
    User --> MCPFrontDoor
    VSCode --> SDK
    MCPFrontDoor --> Contracts
    SDK --> Contracts
    Contracts --> Runtime
    Runtime -. after ADR boundary .-> RustCore
    Coordinator --> Runtime
    Coordinator --> Worker
    Worker --> Gateway
    Gateway --> Providers
    Gateway --> Runtime
    Validation --> VSCode
    Validation --> Contracts
    Validation --> Runtime
    Validation --> RustCore
```

Boundary rules:

1. `clients/vscode/` depends on SDKs and contracts, not service internals.
2. `services/runtime/` owns product truth and can call Rust crates only through the accepted TypeScript-to-Rust boundary.
3. `services/coordinator/` and `services/gateway/` are Runtime clients, not peer sources of truth.
4. `crates/*` are implementation engines. They do not define product endpoints or invent public event names.
5. `validation/*` proves product behavior across clients, contracts, services, and Rust crates.

## Product workflow

The initial clean-branch workflow should be chat-first and task-linked:

```mermaid
sequenceDiagram
    actor User as Developer
    participant Chat as VS Code Datacore Chat
    participant SDK as TypeScript SDK
    participant Runtime as Runtime Service
    participant Core as Rust Core Crates
    participant Coordinator as Coordinator Service
    participant Worker as Worker / Agent
    participant Gateway as Gateway Service
    participant Provider as Model Provider

    User->>Chat: Ask Datacore
    Chat->>Chat: Attach explicit editor/workspace context
    Chat->>SDK: Create chat/task request
    SDK->>Runtime: POST task or chat contract
    Runtime->>Core: Validate through Rust boundary only after ADR acceptance
    Runtime-->>SDK: Return task id, event id, initial state
    SDK-->>Chat: Linked task reference
    Chat-->>User: Show linked task card
    Coordinator->>Runtime: Read runnable work
    Coordinator->>Worker: Dispatch task
    Worker->>Gateway: Request governed model call when needed
    Gateway->>Provider: Call provider
    Gateway->>Runtime: Write governance and usage evidence
    Worker->>Runtime: Write task events and outcome
    Chat->>SDK: Refresh linked task state
    SDK->>Runtime: GET task-team-state
    Runtime-->>SDK: Current lifecycle/team/review state
    SDK-->>Chat: Render read-only task status
    Chat-->>User: Show progress, blockers, or next action
```

This is the workflow the first branch validation should prove before deeper migration work begins.

## What to keep from the current repo

Keep only product truth and proven direction:

```text
README.md
product.md                         # new branch-level product statement
roadmap.md                         # new branch-level product roadmap

docs/
  product/vscode-client/           # accepted chat-first VS Code direction
  architecture/                    # clean architecture docs and boundaries
  decisions/                       # accepted ADRs or new cleanroom ADRs
  migration/                       # migration plan, parity, rollout notes

clients/
  vscode/                          # fresh product client home

contracts/
  http/
  mcp/
  events/
  schemas/

sdks/
  typescript/
  rust/

validation/
  chat-product-flow/
  contract-compatibility/
  migration-parity/
```

Keep the current `clients/vscode-extension/` implementation as the product anchor, but move or rename it only through a deliberate branch cleanup commit.

## What not to carry forward by default

Do not blindly copy:

1. stale imported service docs
2. old `packages/vscode-extension` prototype surfaces
3. duplicate scripts
4. validation clutter that does not prove the new product loop
5. service-local lockfiles
6. unsupported Coordinator/Gateway wiring before the product flow needs it
7. messy TypeScript Runtime internals as the new source layout
8. ambiguous `shared/`, `misc/`, `experimental/`, or `legacy2/` folders

Archive or reference old implementation only when it is needed for parity.

## Five-level naming model

Design the clean branch at five levels first. Do not start by copying current folders and renaming them later.

| Level | Meaning | Naming rule | Examples |
| --- | --- | --- | --- |
| Level 1 | Product area | short plural noun | `clients/`, `contracts/`, `services/`, `crates/`, `validation/`, `docs/`, `tools/` |
| Level 2 | Product surface or capability | product noun, not implementation version | `vscode/`, `runtime/`, `domain/`, `context/`, `chat-product-flow/` |
| Level 3 | Subsystem boundary | capability or layer | `extension/`, `schemas/`, `routes/`, `storage/`, `fixtures/` |
| Level 4 | Internal module group | product behavior or technical layer | `chat/`, `runtime/`, `selection/`, `http/`, `lifecycle/`, `indexing/` |
| Level 5 | Code or contract files | specific behavior, not generic utilities | `controller.ts`, `task-team-state.schema.json`, `conversation.rs`, `client.ts` |

The rule is:

> A new contributor should understand the folder by product responsibility before knowing whether it is TypeScript, Rust, HTTP, MCP, or a migration artifact.

Use implementation prefixes in package metadata when needed, not in every folder name. For example, `crates/context/Cargo.toml` can publish or build package `datacore-context`; the folder can stay `context/`.

## Target clean branch structure

The target shape should separate product surfaces, contracts, services, Rust crates, SDKs, validation, docs, and tools.

This is a target shape, not the first commit shape. The seed should include only the product surfaces needed for the first working loop; deferred service folders such as Coordinator and Gateway should not be created empty.

```text
datacore/
  README.md
  product.md
  roadmap.md
  package.json
  bun.lock
  Cargo.toml

  clients/
    vscode/
      extension/
        package.json
        src/
          extension.ts
          activation.ts
          configuration.ts
          chat/
            controller.ts
            state.ts
            view.ts
            messages.ts
            linked-task-card.ts
          runtime/
            client.ts
            capabilities.ts
            linked-task.ts
          selection/
            context.ts
            limits.ts
        media/
          chat.css
          chat.js
        tests/
          chat/
            controller.test.ts
          selection/
            context.test.ts
      webview/
        src/
          main.ts
          chat/
            linked-task-card.ts
            message-list.ts
        tests/

  contracts/
    README.md
    http/
      openapi.yaml
      paths.json
      examples/
        create-task.request.json
        task-team-state.response.json
    mcp/
      tools/
        create-task.json
        get-task-team-state.json
      examples/
    events/
      event-types.json
      audit-events/
      examples/
    schemas/
      task.json
      task-team-state.json
      chat-request.json
      chat-response.json
      context.json
      memory-search.json

  sdks/
    typescript/
      package.json
      src/
        index.ts
        runtime/
          client.ts
          task-team-state.ts
        contracts/
          types.ts
        errors/
          runtime-error.ts
      tests/
    rust/
      Cargo.toml
      src/
        lib.rs
        runtime/
          client.rs
          task_team_state.rs
        contracts/
          types.rs
        errors/
          runtime_error.rs
      tests/

  services/
    runtime/
      README.md
      package.json
      src/
        index.ts
        configuration.ts
        http/
          server.ts
          routes/
            tasks.ts
            task-team-state.ts
            chat.ts
        mcp/
          server.ts
          tools/
            create-task.ts
            get-task-team-state.ts
        storage/
          events.ts
          tasks.ts
      tests/
    coordinator/
      README.md
      Cargo.toml
      src/
        main.rs
        configuration.rs
        workers/
          loop.rs
          claim.rs
          lease.rs
        runtime/
          client.rs
      tests/
    gateway/
      README.md
      Cargo.toml
      src/
        main.rs
        configuration.rs
        http/
          server.rs
        providers/
          router.rs
          openai.rs
        policy/
          engine.rs
        runtime/
          audit_client.rs
      tests/

  crates/
    domain/
      Cargo.toml
      src/
        lib.rs
        identifiers/
          agent_id.rs
          task_id.rs
        task/
          task.rs
          lifecycle.rs
      tests/
    workspace/
      Cargo.toml
      src/
        lib.rs
        project/
          project.rs
          paths.rs
        settings/
          settings.rs
      tests/
    context/
      Cargo.toml
      src/
        lib.rs
        packing/
          context_pack.rs
          token_budget.rs
        selection/
          selection.rs
      tests/
    memory/
      Cargo.toml
      src/
        lib.rs
        events/
          memory_event.rs
        indexing/
          index.rs
        search/
          search.rs
      tests/
    taskflow/
      Cargo.toml
      src/
        lib.rs
        readiness/
          readiness.rs
        review/
          review.rs
        team/
          team_state.rs
      tests/
    server/
      Cargo.toml
      src/
        lib.rs
        http/
          server.rs
          routes.rs
        mcp/
          server.rs
      tests/

  validation/
    chat-product-flow/
      fixtures/
      run.ts
    contract-compatibility/
      fixtures/
      run.ts
    migration-parity/
      fixtures/
      run.ts
    context-quality/
      fixtures/
      run.ts
    local-product-install/
      run.ts

  docs/
    README.md
    architecture/
      repo-structure.md
      contract-boundaries.md
    decisions/
    product/
    operations/
    migration/

  tools/
    dev/
    release/
    diagnostics/
```

This structure is a target shape, not a loose sample and not permission to create empty folders. Proposed names tend to become permanent, so treat every folder and filename in this document as an architecture decision. Create a folder only when the boundary is real, has an owner, and has code, contracts, docs, or validation that justify its existence.

## Naming acceptance gates

Before adding a new top-level or second-level directory, answer all of these:

1. What product capability does this name represent?
2. Who owns the boundary?
3. What code, contract, validation suite, or doc will live there on day one?
4. Why does this not fit an existing directory?
5. Is the name still accurate if the implementation language changes?
6. Will this name look professional in a public repo, release bundle, and contributor guide?

Reject a proposed folder or file when:

1. it names an implementation accident instead of a product capability
2. it contains `new`, `old`, `v2`, `clean`, `temp`, `misc`, `shared`, or `experimental`
3. it needs a long explanation before a contributor can guess what belongs there
4. it duplicates another boundary with different words
5. it is created "for future use" without code, contract, validation, or docs

## Directory naming rules

Use stable, boring product names:

| Directory | Meaning |
| --- | --- |
| `clients/` | User-facing clients and UI surfaces |
| `clients/vscode/extension/` | VS Code extension host code |
| `clients/vscode/webview/` | Webview UI code if/when it becomes large enough to split |
| `contracts/` | Product-level HTTP, MCP, event, and schema truth |
| `sdks/` | Reusable language clients generated from or validated against contracts |
| `services/` | Networked product services; Rust is the clean-branch target unless a service is intentionally kept as a temporary TypeScript shell |
| `crates/` | Rust implementation crates, with folder names based on product capability |
| `validation/` | Executable product acceptance, contract compatibility, and migration parity validation |
| `docs/architecture/` | Architecture and boundary docs |
| `docs/decisions/` | ADRs only |
| `docs/product/` | User/product roadmap and UX behavior |
| `docs/operations/` | Operator setup, release, support, and runbooks |
| `docs/migration/` | Migration strategy, parity reports, cleanup plans |
| `tools/` | Developer, release, and diagnostics tools, not product runtime logic |

Avoid:

```text
shared/
misc/
new/
old/
legacy2/
experimental/
runtime-v2/
platform2/
tmp-product/
proofs/
```

If a folder needs one of those names, the boundary is probably not mature enough.

## File naming rules

Use lowercase kebab-case for docs and scripts:

```text
product.md
roadmap.md
repo-structure.md
contract-boundaries.md
feature-migration-roadmap.md
runtime-contract-parity.md
chat-product-flow-validation.md
```

Use Rust folder names by product capability. Use the `datacore-*` prefix inside `Cargo.toml`, not as the folder name:

```text
crates/domain/      -> package name "datacore-domain"
crates/workspace/   -> package name "datacore-workspace"
crates/context/     -> package name "datacore-context"
crates/memory/      -> package name "datacore-memory"
crates/taskflow/    -> package name "datacore-taskflow"
crates/server/      -> package name "datacore-server"
```

Use TypeScript package names that describe the API commitment:

```text
@datacore/contracts
@datacore/runtime-client
@datacore/vscode-client
```

Avoid temporary version names in permanent paths:

```text
runtime-v2
new-runtime
clean-runtime
rust-runtime-final
datacore-core/
datacore-store/
```

Versioning belongs in package metadata, contracts, ADRs, and compatibility manifests, not folder names.

Prefer behavior-specific module folders and filenames. Generic filenames become junk drawers.

| Good | Avoid |
| --- | --- |
| `chat/controller.ts` | `controller.ts` at root `src/` |
| `selection/context.ts` | `utils.ts` |
| `runtime/task-team-state.ts` | `state.ts` at root `src/` |
| `runtime/client.ts` | `client.ts` at root `src/` |
| `packing/context_pack.rs` | `core.rs` |
| `packing/token_budget.rs` | `helpers.rs` |
| `events/memory_event.rs` | `types.rs` |
| `team/team_state.rs` | `model.rs` |

Do not create `index.ts`, `mod.rs`, or `lib.rs` as a place for business logic. They should only re-export, wire modules, or define a narrow public API.

## Product modules and ownership

The mature product split should be:

| Module | Owner | Language bias | Responsibility |
| --- | --- | --- | --- |
| VS Code client | `clients/vscode/` | TypeScript | User-facing chat UI, context attachment, linked task visibility, future approval UX |
| Contracts | `contracts/` | JSON/YAML/schema | Stable HTTP, MCP, event, and data contracts |
| TypeScript SDK | `sdks/typescript/` | TypeScript | Client consumption of contracts |
| Rust SDK | `sdks/rust/` | Rust | Rust consumption of the same contracts |
| Runtime service | `services/runtime/` | TypeScript seed; Rust service target after contract stability | Source of truth, task/event/memory APIs |
| Coordinator service | `services/coordinator/` | Deferred; Rust target after lifecycle contracts stabilize | Work dispatch and leases |
| Gateway service | `services/gateway/` | Deferred; Rust target after provider policy contracts stabilize | Model governance and egress |
| Core domain | `crates/domain/` | Rust | Domain types, validation, lifecycle invariants |
| Workspace state | `crates/workspace/` | Rust | Project paths, settings, and local workspace identity |
| Context optimizer | `crates/context/` | Rust | Context compression/cache/retrieve engine |
| Memory/search | `crates/memory/` | Rust | Memory events, indexing, replay, and search internals |
| Taskflow | `crates/taskflow/` | Rust | Readiness, review, lifecycle, and team-state rules |
| Server/sidecar | `crates/server/` | Rust | Optional Rust HTTP/MCP sidecar or future Runtime substrate |

Do not seed `crates/server/` until the product needs a Rust HTTP/MCP substrate. It is shown as a future boundary only; creating it empty would violate the naming acceptance gates.

## Language strategy

Do not aim for pure Rust.

Use:

| Layer | Language |
| --- | --- |
| VS Code extension and webview | TypeScript |
| Fast-changing product orchestration | TypeScript only while contracts are unstable |
| Contract schemas and examples | JSON/YAML |
| Seed Runtime service | TypeScript, to preserve the working M1-M3 product loop while contracts stabilize |
| Future network service shells | Rust target only after their contracts are stable |
| Performance/correctness-heavy engines | Rust |
| Local indexing/search/context/taskflow | Rust |
| Thin shell wrappers | Bash only when needed |

Target model:

```text
VS Code TypeScript client
  -> stable HTTP/MCP/contracts
    -> TypeScript seed Runtime service
      -> Rust domain/context engines through the accepted boundary
```

The three services are not required to stay TypeScript forever, but they should not all become Rust on day one. In the clean branch, the target state is:

| Service | Clean-branch sequence |
| --- | --- |
| Runtime | TypeScript seed first; Rust service only after task, chat, context, and memory contracts stabilize |
| Coordinator | Deferred from seed; Rust after task lifecycle and lease semantics are stable enough to avoid churn |
| Gateway | Deferred from seed; Rust after provider policy, audit, and model-egress contracts are stable enough to avoid churn |

TypeScript remains the right language for the VS Code client and the seed Runtime while product behavior is changing faster than the backend contract. Rust enters first as capability crates (`domain/`, `context/`) and through validation fixtures. The first production TypeScript-to-Rust call requires the accepted ADR to choose the integration mechanism.

## Contract rules

Contracts are product-level truth, not service implementation details.

Rules:

1. The VS Code client imports SDK/contract packages, never service internals.
2. TypeScript and Rust must consume the same schemas or generated contract types.
3. Every endpoint has request/response examples.
4. Every event type has schema, example, and owner.
5. Breaking contract changes require an ADR.
6. Rust components may not invent event names, lifecycle states, evidence keys, or response fields.
7. Contract fixtures must be usable by both TypeScript and Rust tests.
8. Seeded contracts must be verified against the Runtime used by the first product loop before they become branch truth.

Initial contract set should be:

```text
POST /tasks
GET /task-team-state
POST /chat/request
GET /chat/conversations/{id}
GET /context
GET /memory/search
POST /review/verdict
POST /actions/approve
```

Only ship endpoints when the product flow needs them.

## Feature migration roadmap

Migrate by product slice, not by implementation directory.

### Phase 0 - Clean branch skeleton

Deliver:

```text
product.md
roadmap.md
docs/architecture/repo-structure.md
docs/architecture/contract-boundaries.md
docs/migration/feature-migration-roadmap.md
docs/decisions/0024-product-led-rust-core-cleanroom.md
```

Exit criteria:

1. ADR 0024 is accepted before code moves
2. clean folder naming rules are accepted
3. contracts are product-level and verified against the seed Runtime
4. VS Code chat is the first-party product anchor, with MCP front doors explicitly positioned
5. UI migration rule is accepted: reuse VS Code/platform primitives for generic chat, context, settings, diffs, and live status; customize Datacore-specific task/evidence/approval visibility
5. Rust is positioned as core engines first, not a full service rewrite
6. install/F5/first-loop validation is part of the seed gate

### Phase 1 - Chat product loop

Deliver:

1. ask Datacore in VS Code
2. create Runtime task
3. show linked task state
4. honest disconnected/auth/no-data states
5. no dashboard or board

This phase uses a TypeScript Runtime seed while contracts are clarified.

### Phase 2 - Chat response contract

Deliver:

1. real chat request/response contract
2. explicit no-stream and stream variants
3. conversation identity
4. no fake assistant answers
5. model/provider governance link

### Phase 3 - Context and memory

Deliver:

1. current file/selection context
2. project context pack
3. prior similar work
4. memory/search contract
5. Rust context engine candidate behind the same contract

### Phase 4 - Task lifecycle and review visibility

Deliver:

1. task lifecycle summary
2. worker/team state
3. review/rework state
4. handoff notes
5. read-only governance evidence

### Phase 5 - Governed actions

Deliver only after explicit design:

1. approve action
2. apply/edit proposal
3. revert/rollback path
4. permission UX
5. audit and evidence validation

### Phase 6 - Rust internals

Migrate internals in this order:

1. context packing and token-budget logic
2. memory indexing and search
3. workspace identity and local settings
4. task readiness and lifecycle invariants
5. durable local store/replay if the product needs local-first mode
6. optional Rust Runtime server or sidecar after contract stability

Do not migrate a slice unless it has contract fixtures, validation, and rollback.

## Roadmap crosswalk

The VS Code milestone roadmap remains the authority for the VS Code product surface. This cleanroom roadmap controls branch seeding, contract stabilization, Rust adoption, and validation.

| Cleanroom phase | VS Code milestone relationship | Notes |
| --- | --- | --- |
| Phase 0 | Before new VS Code feature work | Accept ADR 0024, seed branch, preserve M1-M3 behavior |
| Phase 1 | M1-M3 preserved | Runtime connection, bounded selection context, and linked task visibility must still work |
| Phase 2 | Next chat-response milestone | Add real chat request/response behavior without fake answers |
| Phase 3 | Future memory/context milestone | Add real memory/search only after contract and UI preview acceptance |
| Phase 4 | Future lifecycle visibility milestone | Add review/rework/team-state visibility without dashboard creep |
| Phase 5 | Future governed-action milestone | Add approve/apply/revert only after threat model and permission UX |
| Phase 6 | Backend migration stream | Move stable internals behind Rust boundaries with validation parity |

## Validation strategy

Every migrated slice needs executable validation that the product behavior improved or stayed compatible.

Recommended validation folders:

```text
validation/chat-product-flow/
validation/contract-compatibility/
validation/migration-parity/
validation/context-quality/
validation/local-product-install/
```

Each validation suite should answer:

1. Does the VS Code chat flow still work?
2. Did the contract shape stay stable?
3. Did TypeScript and Rust produce equivalent output for golden fixtures?
4. Are errors visible and typed?
5. Is rollback possible?
6. Did the user-visible product get faster, clearer, safer, or more useful?

The minimum rule:

> A Rust migration slice is not complete just because Rust compiles. It is complete only when product-level validation passes.

## Legacy handling

Classify old code before deleting or porting it:

| Category | Action |
| --- | --- |
| Product truth | keep and simplify |
| Contract/schema | promote to `contracts/` |
| Useful implementation | migrate behind contract later |
| Prototype UI | archive/reference only |
| Duplicate docs | delete or demote |
| Old scripts and proof harnesses | rewrite under `validation/` only if they still prove the product loop |
| Stale service internals | leave behind unless needed for parity |

Never copy messy implementation just because it exists.

## Mature product concerns to design early

The clean branch should account for:

1. install path
2. local dev path
3. release packaging
4. extension marketplace readiness
5. data directory layout
6. schema versioning
7. upgrade/migration scripts
8. backup/restore
9. auth and token handling
10. audit/event retention
11. observability and support bundles
12. compatibility matrix
13. security review
14. licensing and distribution boundaries
15. local/offline mode
16. rollback between TypeScript and Rust implementations

Minimum gates:

| Concern | First gate |
| --- | --- |
| install path and local dev path | `validation/local-product-install/` runs in Phase 0/1 |
| schema versioning and data directory | contract-provenance decision in ADR 0024 before seeded contracts become truth |
| auth and token handling | first-loop validation covers no-token, auth-failure, and disconnected states |
| security review | required before Phase 5 governed actions such as approve/apply/revert |
| release packaging and marketplace readiness | not seeded until the first product loop is stable and documented |
| rollback between TypeScript and Rust | required before any Rust implementation replaces TypeScript behavior in the product path |

## First deliverable

The first deliverable on the fresh branch should be a design skeleton, not a large code port:

```text
product.md
roadmap.md
docs/architecture/repo-structure.md
docs/architecture/contract-boundaries.md
docs/migration/feature-migration-roadmap.md
docs/decisions/0024-product-led-rust-core-cleanroom.md
```

Then implement only the smallest chat-backed product loop and validate it. Do not move code before ADR 0024 is accepted.
