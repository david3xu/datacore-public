> Public source snapshot: [ADR 0030](decisions/0030-mit-public-source-snapshot.md) governs licensing. Private operating records are excluded; references to past deployments do not establish readiness of this copy.

# Datacore Platform Documentation Map

Last updated: 2026-09-26

## Purpose

This is the entrypoint for the `datacore-platform` documentation set.

Use it to answer three questions quickly:

1. what should I read first?
2. which file is authoritative for which topic?
3. which files describe current truth versus target-state direction?

## Read order

If you know nothing about this repo, read in this order:

1. `README.md`
2. `plan.md`
3. `docs/operations/ai-team-role-profile-book.md`
4. `docs/operations/ai-team-role-allocation.md`
5. `docs/product/todos-roadmap-and-gap-analysis-2026-06-11.md` (active backlog index)
6. one of:
   - `docs/operations/install-to-usage-guide.md`
   - `docs/operations/local-edition-quickstart.md`
   - `docs/platform-usage-flow.md`
   - `docs/architecture/use-case-lifecycle-operations-flow.md`
   - `docs/architecture/human-to-ai-team-execution-flow.md`

Historical cutover/migration records live under `docs/archive/operations/`
(see `docs/archive/operations/README.md`). Do not treat them as current
operator authority.

## Authority map

| Topic | Authority | Notes |
| --- | --- | --- |
| Cross-component sequencing and current status | `plan.md` | Primary plan of record for the staging shell |
| Binding platform contracts and topology decisions | `docs/decisions/` | Accepted ADRs override informal notes |
| AI team role profile book | `docs/operations/ai-team-role-profile-book.md` | Consolidated role profile, identity shape, ownership boundary, MCP bundle, lifecycle responsibility, and escalation guide |
| AI team role allocation | `docs/operations/ai-team-role-allocation.md` | Current hosted dcp2 worker roles, native Codex CLI authentication, and Runtime/Coordinator/bridge/Gateway ownership |
| AI team role runbooks | `docs/operations/ai-team-role-runbooks.md` | Per-role start/during/end operating rules for Claude Desktop, Claude Code, Coordinator, workers, Gateway, and fallback identities |
| Monorepo / cutover history (archived) | `docs/archive/operations/` | Cutover runbooks, migration notes, READY1 disablement — superseded by `plan.md` |
| Coordinator cutover report (archived) | `docs/archive/operations/dcp-mig13-coordinator-cutover-report.md` | Point-in-time `DCP-MIG13` / `DCP-PL4-6` soak evidence |
| Azure Runtime thorough test (archived) | `docs/archive/operations/datacore-azure-thorough-test-2026-10-06.md` | Dated health, lifecycle, repository-check, issue, and scalability evidence for Azure-hosted Datacore |
| Root operator entrypoint | `README.md`, `docker-compose.yml`, `.env.example`, `scripts/bootstrap-platform.sh` | Staging-shell entrypoint and operator surface |
| Ops-only root operational assets | `ops/README.md` | `ops/` is reserved for non-entrypoint operational assets; supported commands stay in `scripts/`, supported topology assets stay in `deploy/` |
| Supported root proof surfaces | thin root `scripts/` facades, `proofs/`, root `.github/workflows/`, imported `services/*` | Supported execution must terminate inside this repo; `proofs/` is verification harness code, not product runtime implementation |
| Documentation guard | `scripts/check-docs.sh` | Verifies key authority docs, local links, `Last updated` stamps, and basic boundary drift |
| Documentation link graph | `scripts/docs-audit.sh` | Repo-wide markdown audit: broken links (active docs), orphans vs `documentation-map.md`, index coverage % |
| Non-authority evidence notes | Non-authority notes have their own local index outside this authority map | Scratchpads/evidence do not override `plan.md`, accepted ADRs, or this map. |
| Product health and release readiness | `docs/operations/product-health-and-release-readiness.md`, `scripts/product-health.sh` | Root product-plane gate across docs, source, contracts, workspace hygiene, artifacts, Local Edition, and release lanes |
| Planning ledger lifecycle proof (archived) | `docs/archive/operations/planning-ledger-lifecycle-proof.md`, `scripts/prove-planning-ledger-lifecycle.sh` | Historical proof narrative; script remains the executable surface |
| Hardcoded / env drift sweep | `docs/hardcoded-issues-audit.md` | Compatibility pointer to the archived audit snapshot; current findings and evidence are in `docs/architecture/codebase-inventory.md` |
| Product interaction boundaries | `docs/architecture/component-interaction-model.md` | Outer contract: front doors, Runtime, Coordinator, workers, Gateway |
| Human-to-AI-worker execution trace | `docs/architecture/human-to-ai-team-execution-flow.md` | Current implementation path from Claude Desktop ask to Runtime truth, Coordinator dispatch, worker execution, and readback |
| Service and request-flow cheat sheet | `docs/architecture/service-and-request-flow-cheat-sheet.md` | One-page developer orientation sheet for service ownership, request flow, placement rules, and anti-patterns; informative only, not a replacement for plan/ADR authority |
| Code map (navigation) | `docs/architecture/code-map.md` | Practical source-tree guide: entrypoints, feature directories, `packages/worker-runtime`, `packages/observability`, `features/shared/value-readers` |
| Runtime workflow failure summary design | `docs/architecture/runtime-workflow-failure-summary-design.md` | Design note for the next Runtime-owned workflow failure summary read, using the WF1 next-action surface plus the first WF3 Coordinator dispatch-rationale slice |
| Workflow productization stream (archived) | `docs/archive/architecture/workflow-productization-*.md`, `whole-codebase-implementation-plan.md` | Closed stream closure records — see archive README |
| Auto workflow current state and blockers | `docs/architecture/auto-workflow-current-state-and-blockers.md` | Current working Claude Desktop -> Runtime -> Coordinator -> worker loop, plus the blockers that prevent full natural-language automation |
| Auto workflow live-seat readiness (archived) | `docs/archive/architecture/auto-workflow-live-seat-readiness.md` | Point-in-time `DCP-AUTO2` readiness assessment |
| Datacore observability roadmap | `docs/architecture/observability-roadmap.md` | Phased plan for making runtime state visible: `DCP-OBS-1` `datacore status` CLI landed; `DCP-OBS-2` rows 2 and 3 landed, row 1 design recorded in [ADR 0021](decisions/0021-wake-worker-dispatch-preflight.md) but not yet implemented; `DCP-OBS-3` read-only dashboard landed, and the first Runtime-owned live graph-stream dashboard follow-on slice is now landed locally |
| Observability dashboard demand spec (archived) | `docs/archive/architecture/observability-dashboard-demand.md` | Historical `DCP-OBS-3` demand spec; dashboard landed |
| Codebase distribution and package boundaries | `docs/architecture/codebase-distribution-and-package-boundaries.md` | Recommended internal package/ownership model for scaling the monorepo |
| Operator automation and script boundaries | `docs/architecture/operator-automation-and-script-boundaries.md` | Target architecture for keeping root scripts reserved for repo-wide entrypoints while moving family commands and reusable automation into owned modules or packages |
| Rust-ready migration roadmap | `docs/architecture/rust-ready-migration-roadmap.md` | Roadmap for contract-first Rust adoption across Gateway, memory indexing, replay/projection, and worker supervision without a full rewrite |
| Product-led cleanroom branch plan | `docs/architecture/product-led-cleanroom-branch-plan.md` | Target-state fresh-branch plan for using Rust migration as a product-led refactor: target directory structure, folder/file naming rules, language split, contract boundaries, migration roadmap, and validation strategy; governed by ADR 0024 |
| Cleanroom branch seed checklist | `docs/migration/cleanroom-branch-seed-checklist.md` | Target-state operational checklist for what to seed, rename, exclude, defer, and validate when creating the fresh product-led Rust-core branch; governed by ADR 0024 |
| Cleanroom branch plan audit (2026-06-25) | `docs/migration/cleanroom-branch-plan-audit-2026-06-25.md` | Point-in-time product-readiness audit of the cleanroom branch plan and seed checklist before ADR 0024 was accepted: verdict, top risks, required pre-branch changes, nice-to-haves, naming/validation review, and cross-document contradictions |
| Directory / repo-shape targets (archived) | `docs/archive/architecture/repo-directory-structure-target.md`, `monorepo-directory-target.md`, `directory-structure-*.md` | Historical structure targets — current shape is `plan.md` + `docs/architecture/code-map.md` |
| Routines-inspired workflow improvements | `docs/architecture/routines-inspired-workflow-improvements.md` | Maps reusable workflow templates, dispatch filters, and resumable session handles into existing service/package/script slots |
| Open structural questions | `docs/architecture/open-structural-questions.md` | Non-authoritative register for undecided architecture/codebase-shape questions that should graduate into ADRs |
| Platform completion roadmap (archived) | `docs/archive/product/completion-roadmap.md` | June 2026 roadmap snapshot; current sequencing is in `plan.md` and the active backlog index |
| Headroom comparator research instructions | `docs/product/headroom-project-research-instructions.md` | Research handoff for studying Headroom's codebase organization, workflow model, and lessons for Datacore; non-binding research evidence unless promoted through plan/ADR updates |
| Datacore VS Code client docs directory | `docs/product/vscode-client/README.md` | Active docs directory for the current VS Code client; current product home is `clients/vscode-extension/`, while the cleanroom target path is owned by the product-led cleanroom branch plan and ADR 0024 |
| Datacore VS Code client architecture | `docs/product/vscode-client/design/product-architecture.md` | Current active VS Code client architecture; cleanroom target path/package split is owned by the product-led cleanroom branch plan and ADR 0024 |
| Datacore VS Code UI/UX design and implementation | `docs/product/vscode-client/design/ui-ux-design-and-implementation.md` | Product UX authority for baseline AI-extension parity, preferred side-panel skeleton, live task visibility, evidence-on-demand, implementation reuse, and Datacore-specific autonomy surfaces |
| Datacore VS Code client roadmap | `docs/product/vscode-client/design/roadmap.md` | Fresh chat-first roadmap beginning from `clients/vscode-extension` Milestone 0 rather than extending the package prototype |
| Datacore VS Code client Milestone 0 instructions | `docs/product/vscode-client/instructions/milestone-0-chat-first-client-shell-instructions.md` | Developer handoff for creating the fresh chat-first VS Code client shell under `clients/vscode-extension/` |
| Datacore VS Code client Milestone 1 instructions | `docs/product/vscode-client/instructions/milestone-1-runtime-connection-instructions.md` | Developer handoff for connecting Chat to Runtime health/readiness/auth and any honest task-backed fallback without inventing chat APIs |
| Datacore VS Code client Milestone 1 F5 acceptance instructions | `docs/product/vscode-client/instructions/milestone-1-f5-acceptance-instructions.md` | Manual Extension Development Host acceptance gate for the completed Milestone 1 chat-only implementation |
| Datacore VS Code client Milestone 2 context preview instructions | `docs/product/vscode-client/instructions/milestone-2-context-preview-instructions.md` | Design-stage preview gate for Datacore-native context, bounded selection attachment, and memory/search availability in Chat |
| Datacore VS Code client Milestone 2 context implementation instructions | `docs/product/vscode-client/instructions/milestone-2-context-implementation-instructions.md` | Developer handoff for bounded opt-in selected-text attachment and honest memory/search not-supported states in Chat |
| Datacore VS Code client preview prototypes | `docs/product/vscode-client/previews/README.md` | Design-stage UI preview gate for chat-changing milestones before implementation begins |
| Datacore VS Code client worker messages | `docs/product/vscode-client/messages/README.md`, `docs/product/vscode-client/messages/milestone-1-runtime-connection-messages.md`, `docs/product/vscode-client/messages/milestone-1-f5-acceptance-messages.md`, `docs/product/vscode-client/messages/milestone-2-context-preview-messages.md`, `docs/product/vscode-client/messages/milestone-2-context-implementation-messages.md` | Copy/paste-ready implementation, report, audit, manual acceptance, and preview prompts for the chat-first client milestones |
| Datacore VS Code client product home | `clients/vscode-extension/README.md` | Package README for the current chat-first client source under `clients/vscode-extension/` |
| Datacore VS Code client Milestone 2 audit and Milestone 3 instructions | `docs/product/vscode-client/instructions/milestone-2-context-audit-instructions.md`, `docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-audit-instructions.md`, `docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-implementation-instructions.md`, `docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-preview-audit-instructions.md` | Audit gate for Milestone 2 context and the preview, preview-audit, implementation, and audit handoffs for Milestone 3 chat-linked task visibility |
| Datacore VS Code client Milestone 2 audit and Milestone 3 worker messages | `docs/product/vscode-client/messages/milestone-2-context-audit-messages.md`, `docs/product/vscode-client/messages/milestone-3-chat-linked-visibility-implementation-messages.md`, `docs/product/vscode-client/messages/milestone-3-chat-linked-visibility-preview-audit-messages.md` | Copy/paste-ready prompts for the Milestone 2 audit and the Milestone 3 preview audit and implementation |
| Datacore VS Code client milestone previews | `docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md`, `docs/product/vscode-client/previews/milestone-2-context-preview.md`, `docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md` | Design-stage UI previews for Milestones 1 through 3, produced under the preview gate before implementation |
| Datacore VS Code client milestone implementation reports | `docs/product/vscode-client/reports/milestone-0-implementation-report.md`, `docs/product/vscode-client/reports/milestone-1-implementation-report.md`, `docs/product/vscode-client/reports/milestone-2-implementation-report.md`, `docs/product/vscode-client/reports/milestone-3-implementation-report.md` | Implementation evidence for Milestones 0 through 3 of the chat-first client |
| Datacore VS Code client extension-skeleton prototype | `docs/product/vscode-client/prototypes/extension-skeleton/README.md` | F5-runnable VS Code extension skeleton reproducing a Copilot-style Sessions and Conversation chat layout; a prototype, not product source |
| Datacore VS Code client Headroom research | `docs/product/vscode-client/research/headroom/headroom-research-report.md`, `docs/product/vscode-client/research/headroom/headroom-deep-research-instructions.md`, `docs/product/vscode-client/research/headroom/headroom-deep-research-report.md`, `docs/product/vscode-client/research/headroom/headroom-standalone-research-instructions.md`, `docs/product/vscode-client/research/headroom/headroom-standalone-deep-research-instructions.md`, `docs/product/vscode-client/research/headroom/headroom-local-validation-instructions.md`, `docs/product/vscode-client/research/headroom/headroom-local-validation-messages.md`, `docs/product/vscode-client/research/headroom/headroom-local-validation-report.md` | Research instructions, prompts, and reports on the Headroom context-compression tool and its local validation |
| Datacore for VS Code prototype docs directory (superseded) | `docs/product/vscode-extension/README.md` | Historical package-based prototype docs and implementation reports; no longer the active product roadmap |
| Datacore for VS Code prototype audit and drift checklist (superseded) | `docs/product/vscode-extension/design/audit-and-drift-checklist.md` | Historical checklist from the package prototype; use only as reference evidence |
| Datacore for VS Code prototype roadmap (superseded) | `docs/product/vscode-extension/design/roadmap.md` | Historical package-based roadmap; active roadmap is `docs/product/vscode-client/design/roadmap.md` |
| Datacore for VS Code prototype design notes (superseded) | `docs/product/vscode-extension/design/positioning.md`, `docs/product/vscode-extension/design/chat-mvp.md`, `docs/product/vscode-extension/design/worker-visibility.md`, `docs/product/vscode-extension/design/change-visibility-and-conflicts.md` | Historical design notes from the package prototype; reference evidence only |
| Datacore for VS Code prototype milestone instructions (superseded) | `docs/product/vscode-extension/instructions/implementation-kickoff.md`, `docs/product/vscode-extension/instructions/milestone-2-task-status-instructions.md`, `docs/product/vscode-extension/instructions/milestone-3-task-list-detail-instructions.md`, `docs/product/vscode-extension/instructions/milestone-4-worker-visibility-instructions.md`, `docs/product/vscode-extension/instructions/milestone-5-timeline-evidence-instructions.md`, `docs/product/vscode-extension/instructions/milestone-5.1-source-architecture-refactor-instructions.md`, `docs/product/vscode-extension/instructions/milestone-5.5-code-change-visibility-instructions.md`, `docs/product/vscode-extension/instructions/milestone-6-chat-mvp-instructions.md` | Historical developer handoffs for the package prototype milestones |
| Datacore for VS Code prototype implementation reports (superseded) | `docs/product/vscode-extension/reports/milestone-2-implementation-report.md`, `docs/product/vscode-extension/reports/milestone-3-implementation-report.md`, `docs/product/vscode-extension/reports/milestone-4-implementation-report.md`, `docs/product/vscode-extension/reports/milestone-5-implementation-report.md`, `docs/product/vscode-extension/reports/milestone-5.1-implementation-report.md`, `docs/product/vscode-extension/reports/milestone-5.5-implementation-report.md` | Historical implementation evidence for the package prototype milestones |
| Datacore overview | `docs/datacore-overview.md` | Synthesis and orientation document; binding detail stays with `README.md`, `plan.md`, this map, the component interaction model, and the accepted ADRs |
| Infrastructure directory | `infra/README.md` | Current hosted Bicep and dcp2 worker setup source; this machine uses Azure-hosted DataCore and keeps Local Edition disabled |
| Implementation TODO index (roadmap + gap analysis) | `docs/product/todos-roadmap-and-gap-analysis-2026-06-11.md` | Single checklist index; Wave-1 P1-NEAR gaps **3/5/6/7/10** closed at `0.1.65` |
| Product readiness roadmap (P-series, archived) | `docs/archive/product/product-readiness-roadmap-2026-06-09.md` | P0/P1 shipped history; active backlog: `docs/product/todos-roadmap-and-gap-analysis-2026-06-11.md` |
| AI team role gap analysis (archived) | `docs/archive/operations/ai-team-role-gap-analysis.md` | June 2026 analysis snapshot; current hosted roles are in role allocation and the dcp2 manifest |
| AI team workflow traps | `docs/operations/ai-team-workflow-traps.md` | Failure modes of the lifecycle as observed by running it: scope and workspace traps, the three-step config rule, past-runnable-lane recovery, evidence-gate scope, and the reading traps where a green signal attests to something adjacent. Owns failure modes only; the protocol itself stays with `claude-desktop-auto-workflow.md` and `review-rework-close-protocol.md` |
| Local Edition quickstart | `docs/operations/local-edition-quickstart.md` | Short operator path to a running Local Edition stack |
| Agent trace export | `docs/operations/agent-trace-export.md` | How worker run logs become an evidence bundle: the embedded `worker_run_metadata` attribution contract, exact project/task selection, excluded-log accounting, replacement semantics, MIGRATION-GAPS.md, and why legacy logs are intentionally unverifiable |
| micro1 door-keeper runbook | `docs/operations/micro1-project-runbook.md` | Front-door runbook for Claude Desktop on the micro1 entry: the 29-tool `front_door` surface it actually has, the plan-launch-review loop, what to escalate to the operator, and why the trace bundle is not the competition's trajectory deliverable |
| Phase 4.5 cache hints guide | `docs/product/phase-4.5-cache-hints-guide.md` | Consumer-adoption guide for the `cache_hints` field in `front_door_briefing`: Anthropic API example, savings model, what-not-to-do |
| Phase 4 specs (archived) | `docs/archive/product/phase-4-implementable-spec.md`, `phase-4-test-coverage-followup.md` | Landed Phase 4 implementation record |
| Phase 5+ strategy | `docs/product/phase-5-plus-strategy.md` | Strategy doc for phases 5–8: lazy/agentic memory access, semantic retrieval, per-worker context profiles, typed handoff scratchpad |
| Phase 5 lazy memory guide | `docs/product/phase-5-lazy-memory-guide.md` | Consumer-adoption guide for `memory_access_patterns` in `front_door_briefing.role_guidance`: v1→v3 contract migration, explicit model aliases and optional worker defaults, worker/operator/wrapper-author roles, token-savings model |
| Phase 8 handoff scratchpad | `docs/product/phase-8-handoff-scratchpad.md` | Convention for using `note` events as typed handoff scratchpad between workers in a task lifecycle; write/read recipes; why no new event type was added |
| Idea-to-product lifecycle target | `docs/product/idea-to-product-lifecycle-target.md` | High-level north-star from idea intake through product-health, release, operation, support, and lessons |
| Personal Decision OS blueprint | `docs/product/personal-decision-os/README.md` | Product strategy and architecture blueprint for Datacore as a universal personal and role-specific decision operating system |
| Lifecycle workflow | `docs/architecture/use-case-lifecycle-operations-flow.md` | Authoritative software-team sequence across the lifecycle |
| Software-team lifecycle target | `docs/software-development-lifecycle-target.md` | Current implementation contract for how Datacore models the software-team lifecycle beyond the execution spine |
| Human/operator usage mental model | `docs/platform-usage-flow.md` | Product-level explanation of how Datacore is used |
| Practical install-to-usage flow | `docs/operations/install-to-usage-guide.md` | Operator and front-door setup path |
| AI front-door and worker support posture | `docs/ai-client-support-matrix.md` | Current machine's Azure-hosted dcp2 setup, native CLI worker roster, authentication path, and separate Local Edition status |
| Azure CLI lifecycle guide (archived) | `docs/archive/operations/azure-cli-lifecycle-playbook.md` | Historical custom-wrapper playbook; current hosted worker source is the dcp2 manifest and `infra/README.md` |
| Azure workload plan (archived) | `docs/archive/operations/azure-workload-plan.md` | August 2026 cost/credit snapshot; not current billing authority |
| Azure hybrid deployment plan (archived) | `docs/archive/architecture/azure-hybrid-deployment-plan.md` | Historical target-state plan; current infrastructure source is `infra/README.md`, governed by ADRs 0025–0028 |
| Front-door handbook + auto-workflow | `docs/operations/front-door-claude-desktop-handbook.md`, `docs/operations/claude-desktop-auto-workflow.md` | Current implementation workflow (`DCP-FD2` landed; review auto-dispatch opt-in since **0.1.65**) |
| Front-door MCP tool surface reference | `docs/operations/front-door-mcp-tool-surface.md` | Exact tool membership for the seven role-scoped MCP bundles plus the operational implications for the `front_door` bundle (log_event substitute, source-field rule, blocked-task termination gap); derived from `packages/runtime-contracts/src/role-skills.ts` and `services/runtime/src/platform/contracts/mcp-tools.ts` |
| Front-door supported workflow bundle | `docs/operations/front-door-supported-workflow-bundle.md` | Compact supported-bundle reference for the current front-door helper family, workflow stories, and proof surfaces |
| Claude Desktop auto workflow | `docs/operations/claude-desktop-auto-workflow.md` | `DCP-AUTO1-1` multi-round operating protocol for Claude Desktop driving Runtime-backed AI worker work |
| Claude Desktop planning-ledger protocol | `docs/operations/claude-desktop-planning-ledger-protocol.md` | `DCP-AUTO1-2` protocol for Claude Desktop using the existing Runtime planning ledger during multi-round work |
| AI worker evidence contract | `docs/operations/ai-worker-evidence-contract.md` | `DCP-AUTO1-4` worker-facing contract for writing Runtime evidence, review verdicts, blockers, and ledger evidence links |
| Forced code/doc discipline | `docs/operations/forced-code-doc-discipline.md` | Target contract for making code-change, documentation, and graph-evidence discipline enforceable by Runtime gates instead of worker memory |
| Role-scoped tool bundles | `docs/operations/role-scoped-tool-bundles.md` | Target contract for reducing MCP tool exposure by AI role/skill while keeping Runtime as the full tool authority |
| AI software lifecycle platform model | `docs/operations/ai-software-lifecycle-platform.md` | Target operating model for Datacore as an AI-assisted lifecycle platform, including current/near-term/future status and Syntion 404/402 as an applied example |
| Review rework close protocol | `docs/operations/review-rework-close-protocol.md` | `DCP-AUTO1-5` protocol for implementation -> review -> rework/approve -> close through Runtime truth and Coordinator follow-through |
| Operating discipline for AI agents on this team | `services/runtime/docs/playbooks/team-of-specialists.md` | Binding playbook of specialist/coordinator/operator roles and session routines for AI agents working on Datacore-coordinated projects |
| Runtime-owned planning ledger (archived note) | `docs/archive/architecture/runtime-owned-planning-ledger.md` | Explanatory note superseded by [ADR 0020](decisions/0020-runtime-owned-planning-ledger.md) |
| AI behavior observation window (archived) | `docs/archive/operations/AI_BEHAVIOR_OBSERVATION_WINDOW.md` | Point-in-time value-prop comparison for Runtime → Coordinator → worker path |
| Memory adapter and relevance productionization (archived) | `docs/archive/product/memory-adapter-and-relevance-productionization-plan.md` | Executed `DCP-MEM2` / `DCP-MEM3` bundle record; active operator surfaces are the phase guides and `scripts/product-health.sh` |
| Local Edition packaging plan (archived) | `docs/archive/product/local-edition-packaging-plan.md` | Historical packaging target; operator path is `local-edition-quickstart.md` + `local-edition-user-guide.md` |
| Local Edition end-user install/use | `docs/operations/local-edition-user-guide.md` | Packaged local flow for installs that choose Local Edition; this operator machine uses hosted DataCore |
| Azure CLI worker bootstrap (archived) | `docs/archive/product/azure-cli-worker-bootstrap.md` | Retired wrapper-era contract; current hosted worker source is `infra/hosted/dcp2-worker-fleet.json` |
| User-readiness evidence diagnosis (archived) | `docs/archive/architecture/user-readiness-diagnosis-deep.md` | June 2026 Local Edition workstation diagnosis; not current hosted setup guidance |
| Target repo shape (archived) | `docs/archive/architecture/monorepo-directory-target.md` | Target-state tree record, not present reality |
| External-facing project overview | `docs/project-brief/Datacore-Project-Brief.md` | Canonical external-facing brief |
| External-facing research framing | `docs/project-brief/Datacore-Research-Interest-Statement.md` | One-page research-interest statement for PhD/research conversations; high-level by design, claims verified against source 2026-06-12 |
| External-facing workflow diagram | `docs/project-brief/Datacore-Workflow-Diagram.svg` | Standalone print-ready workflow diagram (front door, three services, workers, packages); companion to the research statement |
| External-facing idea derivation diagram | `docs/project-brief/Datacore-Idea-Derivation.svg` | Standalone print-ready logic-chain diagram (premise, three forced problems, conclusion, three services); companion to the research statement |
| External-facing research map diagram | `docs/project-brief/Datacore-Research-Map.svg` | Standalone print-ready one-slide merge: premise, architecture, and four numbered research-question pins with a key; companion to the research statement |
| Worker graph emission contract | `docs/operations/worker-graph-emission-contract.md` | Contract for worker-emitted graph evidence and code-node linkage |
| Hotspot refactor playbook | `docs/architecture/hotspot-refactor-playbook.md` | Refactor discipline for high-churn Runtime hotspots |
| Refactor PR review checklist | `docs/architecture/refactor-pr-review-checklist.md` | PR checklist for structural refactors |
| Codebase remediation plan | `docs/architecture/codebase-remediation-plan.md` | In-place plan for `main`: how a newcomer reads the codebase, rules that stop half-finished transitions, definition of done, and staged work (inventory, systematic diagnosis, stabilise, finish transitions, Azure model removal, paused features, deployment from repo, docs sweep), with an end-of-session handoff section |
| Codebase inventory | `docs/architecture/codebase-inventory.md` | Stage 0 of the remediation plan: every service, deploy surface, package, client and gate classified live, dormant or dead from deployment, import-graph and CI evidence |
| Token spend reduction | `docs/architecture/token-spend-reduction.md` | Near-term token-efficiency tactics |
| Token spend roadmap | `docs/architecture/token-spend-roadmap.md` | Phased token-spend improvement roadmap |
| Secrets hygiene audit (P3-2) | `docs/security/secrets-hygiene-audit-2026-06-13.md` | Log/JSONL/error-path audit evidence and residual-risk register |
| Local Edition threat model | `docs/security/threat-model.md` | Trust boundaries, threats, mitigations, and residual risk for operator laptop + sidecar stack (P3-1) |
| Services workspace contract | `services/README.md`, `services/AGENTS.md` | Cross-service staging-shell contract; not a substitute for root `AGENTS.md` |
| Coordinator component docs | `services/coordinator/docs/operations/quickstart.md`, `services/coordinator/docs/operations/operator-runbook.md`, `services/coordinator/docs/operations/ai-team-worker-bundle.md` | Component-canonical operator docs; legacy cutover record archived at `docs/archive/operations/coordinator-legacy-cutover.md` |
| Gateway component docs | `services/gateway/docs/operations/quickstart.md`, `services/gateway/docs/operations/operator-runbook.md` | Component-canonical operator docs; indexed from `services/gateway/README.md` |
| Runtime customer entry | `services/runtime/USER-GUIDE.md`, `services/runtime/SETUP.md` | Customer-facing install and first-use guides |
| Runtime deploy guides | `services/runtime/deploy/customer-bundle/USER-GUIDE.md`, `services/runtime/deploy/docker/README.md`, `services/runtime/deploy/terraform/README.md` | Distribution and deploy topology operator notes |
| Runtime architecture docs | `services/runtime/docs/architecture/DIRECTORY.md`, `services/runtime/docs/architecture/adapter-contract.md`, `services/runtime/docs/architecture/api-surface.md`, `services/runtime/docs/architecture/event-model.md`, `services/runtime/docs/architecture/graph-foundation-boundary.md` | Runtime-internal architecture reference |
| Local Edition key rotation | `docs/operations/local-edition-key-rotation.md` | Bounded-blip rotation for optional Local Edition LiteLLM and Azure provider credentials; official CLI workers bypass this path |
| Local Edition configuration | `deploy/local-edition/CONFIG.md` | Config-generation contract for Local Edition, including the optional default-off LiteLLM profile |
| Local Edition model pricing snapshot | `deploy/local-edition/PRICING.md` | 2026-08-11 Azure rate snapshot for optional Local Edition cost middleware; not official CLI billing |
| Archived Azure hybrid deployment plan | `docs/archive/architecture/azure-hybrid-deployment-plan.md` | August 2026 target-state and migration design snapshot |
| Archived Azure workload plan | `docs/archive/operations/azure-workload-plan.md` | August 2026 resource, cost, and credit snapshot |
| Archived Azure CLI lifecycle playbook | `docs/archive/operations/azure-cli-lifecycle-playbook.md` | Historical custom Azure CLI wrapper guidance |
| Archived Azure CLI worker bootstrap | `docs/archive/product/azure-cli-worker-bootstrap.md` | Historical wrapper-era identity and install contract |
| Archived hardcoded issues audit | `docs/archive/operations/hardcoded-issues-audit.md` | Superseded audit snapshot; use the current codebase inventory |
| Archived completion roadmap | `docs/archive/product/completion-roadmap.md` | June 2026 cross-product plan; sequencing now belongs to `plan.md` and the active backlog index |
| Archived AI team role gap analysis | `docs/archive/operations/ai-team-role-gap-analysis.md` | June 2026 analysis snapshot; current roles are in role allocation and the dcp2 manifest |
| Archived user-readiness diagnosis | `docs/archive/architecture/user-readiness-diagnosis-deep.md` | June 2026 Local Edition workstation diagnosis, retained as evidence |
| Postgres recovery runbook | `docs/operations/postgres-recovery-runbook.md` | Recovery procedure written from the 2026-08-09 concurrent-writer incident: read-only diagnosis first, the `pg_resetwal` stale-counter trap, the `enable_seqscan` differential test for catalog index/heap divergence, `REINDEX SYSTEM` and `DROP CASCADE` repairs, validation through the shipped read surfaces, promotion, root cause, and three falsified hypotheses |
| Runtime operations docs | `services/runtime/docs/operations/backup-and-restore.md`, `services/runtime/docs/operations/claude-code-single-entry-bootstrap.md`, `services/runtime/docs/operations/credential-rotation.md`, `services/runtime/docs/operations/diagnostics.md`, `services/runtime/docs/operations/observability.md`, `services/runtime/docs/operations/release.md`, `services/runtime/docs/operations/runtime-mcp-connection-kit.md` | Runtime operator runbooks |
| Runtime product docs | `services/runtime/docs/product/licensing-and-distribution.md`, `services/runtime/docs/product/v1-scope.md`, `services/runtime/docs/product/vision.md` | Runtime product scope and commercial posture |
| Runtime DF migration (archived) | `docs/archive/runtime-migration/README.md` | Completed legacy-office migration evidence (DCR-DF1–DF6) |
| Runtime historical reviews (archived) | `docs/archive/runtime-reviews/README.md` | Imported slice review notes from early Runtime MVP |
| Historical / superseded notes | `docs/archive/README.md`, `docs/archive/reviews/`, `docs/archive/architecture/`, `docs/archive/operations/`, `docs/archive/product/`, `docs/archive/runtime-migration/`, `docs/archive/runtime-reviews/` | Archived scratchpads, diagnoses, fixed evidence carriers, landed bundle records, and superseded strategy/architecture surfaces — see archive README for the full inventory |

## Current-state caveat

This repo is the staging shell for the future Datacore monorepo.

That means:

- `datacore-platform` is the live MCP-facing system; the legacy
  AI-team office at `~/Developer/datacore` is retired
- `datacore-platform` is not yet the final `datacore` product repo
  (the rename itself is still pending, separately from liveness)
- root compose, proof, and CI surfaces now exist here
- imported `services/*` are the supported code path for staging-shell
  execution
- Runtime is the current lifecycle truth anchor
- Coordinator and Gateway are real internal services, but support rows
  still depend on proof and cutover gates
- docs here must distinguish current reality from target-state direction

## Current authority rule

This documentation set is intentionally layered:

- `plan.md` remains authoritative for cross-component sequencing and
  status
- accepted ADRs in `docs/decisions/` remain authoritative for contracts
  and topology
- historical cutover/migration records live under `docs/archive/operations/`
  and `docs/archive/runtime-migration/`; do not treat them as current
  operator authority

If another markdown file disagrees with one of those three sources, that
file is stale and should be corrected or demoted.

## Authority policy

Use these rules when adding or changing Markdown:

- one active topic should have one active authority surface
- landed bundle plans belong under `docs/archive/product/`
- fixed evidence and one-off workstation records belong under
  `docs/archive/operations/`
- executed migration records belong under `docs/archive/operations/` or
  `docs/archive/architecture/` once they stop driving current work
- active root `docs/product/` and root `docs/operations/` are curated
  surfaces; adding a new top-level Markdown file there should require
  updating this map and `scripts/check-docs.sh` in the same change
- active docs may point to archive paths only as explicit historical
  references, never as the current source of truth
- service-local `docs/` trees are component-canonical: platform-wide
  topics belong in root `docs/`; Coordinator/Gateway/Runtime operator
  surfaces stay under `services/<service>/docs/` and are indexed here
  and from each service `README.md`
- active authority docs must not route current truth to working notes;
  mention non-authority notes only descriptively, not as the place a
  reader should go to learn current truth

Current curated root `docs/product/` set (archive pointers are labeled):

- `docs/product/phase-4.5-cache-hints-guide.md`
- `docs/product/phase-5-plus-strategy.md`
- `docs/product/phase-5-lazy-memory-guide.md`
- `docs/product/phase-8-handoff-scratchpad.md`
- `docs/product/idea-to-product-lifecycle-target.md`
- `docs/product/todos-roadmap-and-gap-analysis-2026-06-11.md`

Current curated root `docs/operations/` set (archive pointers are labeled):

- `docs/operations/ai-software-lifecycle-platform.md`
- `docs/operations/ai-team-role-allocation.md`
- `docs/operations/ai-team-role-profile-book.md`
- `docs/operations/ai-team-role-runbooks.md`
- `docs/operations/claude-desktop-auto-workflow.md`
- `docs/operations/claude-desktop-planning-ledger-protocol.md`
- `docs/operations/forced-code-doc-discipline.md`
- `docs/operations/front-door-claude-desktop-handbook.md`
- `docs/operations/front-door-mcp-tool-surface.md`
- `docs/operations/front-door-supported-workflow-bundle.md`
- `docs/operations/ai-worker-evidence-contract.md`
- `docs/operations/worker-graph-emission-contract.md`
- `docs/operations/install-to-usage-guide.md`
- `docs/operations/local-edition-quickstart.md`
- `docs/operations/local-edition-user-guide.md`
- `docs/operations/product-health-and-release-readiness.md`
- `docs/operations/review-rework-close-protocol.md`
- `docs/operations/role-scoped-tool-bundles.md`

## Historical notes

These files are retained for audit history and background, but they are
not current authority surfaces:

- `docs/archive/WORKING.md`
- `docs/archive/components/`
- `docs/archive/reviews/`
- `docs/archive/architecture/`
- `docs/archive/architecture/user-readiness-diagnosis.md`
- `docs/archive/operations/`
- `docs/archive/product/`

## By task type

If you are working on:

- migration or repo structure:
  read `plan.md`,
  `docs/archive/operations/dcp-mig13-coordinator-cutover-report.md`,
  `docs/archive/operations/monorepo-migration.md`,
  `docs/archive/operations/live-datacore-cutover-readiness.md`,
  `docs/archive/operations/live-datacore-final-cutover-checklist.md`,
  `docs/archive/operations/live-datacore-cutover-runbook.md`,
  `docs/archive/operations/github-monorepo-cutover-workflow.md`,
  `docs/architecture/codebase-distribution-and-package-boundaries.md`,
  `docs/architecture/open-structural-questions.md`
- lifecycle and team workflow:
  read `plan.md`,
  `docs/architecture/use-case-lifecycle-operations-flow.md`,
  `docs/architecture/human-to-ai-team-execution-flow.md`,
  `docs/decisions/0020-runtime-owned-planning-ledger.md`,
  `docs/platform-usage-flow.md`,
  `docs/software-development-lifecycle-target.md`
- memory, warm-start, or session context:
  read `plan.md`,
  `docs/product/phase-5-lazy-memory-guide.md`,
  `docs/archive/product/memory-adapter-and-relevance-productionization-plan.md`,
  `docs/operations/install-to-usage-guide.md`,
  `docs/platform-usage-flow.md`,
  `docs/architecture/component-interaction-model.md`
- front doors, workers, graph roadmap closure, or operator usage:
  read `docs/operations/install-to-usage-guide.md`,
  `docs/operations/ai-team-role-allocation.md`,
  `docs/ai-client-support-matrix.md`,
  `docs/operations/front-door-claude-desktop-handbook.md`,
  `docs/architecture/component-interaction-model.md`,
  `docs/architecture/human-to-ai-team-execution-flow.md`,
  then run `scripts/check-docs.sh` before closing the change
- product health, artifact readiness, or release proof:
  read `docs/operations/product-health-and-release-readiness.md`,
  use `scripts/platform-live-inventory.sh --require-core` for no-restart live inventory,
  then run the matching `scripts/product-health.sh` lane
- real product readiness or `datacore-live` disablement:
  read `docs/archive/product/real-product-readiness-and-live-disable-plan.md`,
  `docs/archive/operations/live-datacore-cutover-readiness.md`,
  `docs/archive/operations/live-datacore-final-cutover-checklist.md`, and
  `docs/archive/operations/live-datacore-cutover-runbook.md`
- Local Edition packaging and packaged user flow:
  read `docs/archive/product/local-edition-packaging-plan.md`,
  `docs/operations/local-edition-user-guide.md`,
  `docs/product/phase-5-lazy-memory-guide.md`,
  `docs/archive/product/memory-adapter-and-relevance-productionization-plan.md`,
  `infra/hosted/dcp2-worker-fleet.json`,
  `infra/README.md`

## Public source snapshot

- [Public source scope](public-source-scope.md)
- [MIT release decision](decisions/0030-mit-public-source-snapshot.md)
