---
node_id: worker-launcher-preflight
aliases: ["worker-launcher-preflight"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/worker-launcher-preflight.ts
kind: guard
layer: front-door
depends_on:
  - services/runtime/src/features/workers/service.ts
risk: medium
code_sha: 0571076dfa297410cc14302808ec06267e19ac23
last_verified: 2026-06-14
tags: [front-door, worker-liveness]
---

# worker-launcher-preflight.ts
## Summary
Guard that validates launcher presence before advancing wake-worker flows, keeping tasks from proceeding when no live worker bridges exist and surfacing the prescribed remediation guidance.
## Responsibilities
- Convey an `ok` vs `blocked` preflight status derived from current `WorkerView` snapshots so callers know whether continuing a task violates the launcher contract.
- Record the checked timestamp plus live and eligible worker counts as stable invariants that downstream logic and telemetry can rely on.
- Surface a repeatable remediation contract (remediation kind, action text, structured details, verification hints) whenever the gate blocks, letting operator playbooks target the exact host bridge + coordinator commands.
## Edges
- Depends on worker liveness snapshots emitted by [[workers]].
- Consumed by [[actions.ts]] (launcher preflight check prior to `wake_worker`) and any other flows that must gate on live launcher presence.
## Decisions
- Launcher preflight only applies to projects listed in `gateProjects` (or all via `*`), keeping gating configurable per project.
- Blocked responses always include the documented `WORKER_LAUNCHER_REMEDIATION_KIND`, a host-bridge-plus-coordinator remediation shape, and a retriable condition so operators can follow a single prescribed remediation play.
## Risk / gotchas
- Modifying `remediation_details` or the remediation kind/action text risks breaking automation/scripts that parse the guard output to trigger `start-host-worker-bridge.sh` and the `wake_worker` retry signal.
- Misreporting live or eligible worker counts erodes the guard guarantee and may hide a blocked state that should prevent `wake_worker` from running.
## Open the real code when
- You need the exact remediation payload fields (`launcherPresenceRemediation`) for tooling that renders commands, env vars, and verification cues.
- You must confirm how `checked_at`, worker counts, and the `status` enum are produced so caller contracts and telemetry labels stay aligned.
- You want to verify which projects opt into this guard via `isWorkerLauncherPreflightGated` before modifying task gating logic.
