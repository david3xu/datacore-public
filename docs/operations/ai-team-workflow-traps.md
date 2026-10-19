# AI team workflow traps

How the lifecycle fails in practice, and what each failure actually means.

This document owns **failure modes only**. It does not restate the protocol —
that is owned elsewhere and should not be duplicated here:

- `claude-desktop-auto-workflow.md` — the round loop the front door runs
- `review-rework-close-protocol.md` — implementation → review → rework → close
- `ai-team-role-runbooks.md` — per-role start/during/end rules
- `docs/architecture/human-to-ai-team-execution-flow.md` — the execution trace

Every entry below was produced by running the workflow, not by reading it. Where
a fix has landed the entry says so, because the symptom is still worth
recognising in an older instance.

---

## The shape almost all of these share

**A signal attests to something adjacent to what it appears to attest to.**

A preflight reports the task is ready — it checked shape, not reachability. A
health endpoint returns 200 — it proved a process is listening, not that the
process can do its job. A status says completed — it records a claim, not the
work. When a green signal disagrees with reality, ask what the signal actually
measured before doubting the reality.

---

## Dispatch traps

### Nothing ever claims the task

**Symptom.** `dispatch_preflight: ok`, `worker_launcher_preflight: ok`, workers
heartbeat-live, and no `coordination_claimed` — ever. No failure event either.

**Cause.** The task's project is outside `DATACORE_COORDINATOR_PROJECT_SCOPE`.
The Coordinator is healthy and polling; the task is simply invisible to it.
`poller_tick_ok` with `candidate_count: 0` is the tell.

**Do.** Check the scope before doubting the Coordinator. Preflight does not
verify scope reachability — a green preflight for an unreachable project is a
known gap, not a contradiction.

### Claimed, then immediately blocked

**Symptom.** `coordination_claimed` followed within a second by
`coordination_escalated` and `task_block`, reason `project_workspace_mapping_missing`.

**Cause.** The project has no entry in `DATACORE_WORKER_PROJECT_WORKSPACES`, so a
worker has nowhere to run.

**Do.** This one is loud and names itself. Add the mapping, then follow the
three-step rule below — the mapping alone changes nothing.

### Dispatch requested, never dispatched

**Symptom.** `coordination_dispatch_requested` with no `coordination_dispatched`,
and the bridge answering `/health` with 200.

**Cause.** The bridge process predates the configuration change and is still
polling the old project list. A process holds the environment it started with.

**Do.** Restart the bridge. `doctor.sh` reports `bridge_dispatch:running_identity`
when the running identity differs from the configured one — but it compares
identity, not poll scope, so a stale scope passes that check.

### Heartbeat-live is not dispatchable

**Symptom.** `get_workers` reports a healthy fleet — `live_count: 13`, every worker
`heartbeat_live` — and every task dispatched against it escalates immediately with
`worker_launcher_not_live`.

**Cause.** Those are two different signals. Heartbeat liveness is recorded state in the
Runtime; launcher presence requires the host worker bridge process to be running and
polling. The fleet view reports the first and dispatch depends on the second, so a fleet
can read fully live while nothing on it can be dispatched to.

The usual way in: the stack was restarted and every container came back healthy. The bridge
is **not a container**, so `docker compose` never restarts it — see step 3 of the three-step
rule below. `worker-presence.json` keeps its last-written entries, which read as live.

**Do.** Before fanning out, dispatch **one** task and watch it, or call
`explain_task_blockers` on it. Do not plan parallel dispatch off `live_count`. The
host-side check is the bridge's own port:

```
curl -s http://127.0.0.1:<bridge-port>/health   # ok:true, poll_enabled:true
```

An empty reply there, with containers healthy, is this trap exactly.

---

---

## The three-step rule

Changing configuration takes **three** steps, and doing one or two silently
achieves nothing:

1. **Edit the bundle `.env`.**
2. **Re-run the install.** Services read `generated/coordinator.env` and
   `generated/gateway.env`, not the bundle `.env`. Without this the containers
   keep the old values.
3. **Restart the host worker bridge.** It is not a container; `docker compose`
   does not touch it.

Nothing warns you when you stop after step one.

### A shell variable beats the file

`docker compose` resolves `${VAR}` from the **inherited environment before** the
`.env` file. A stray `DATACORE_HTTP_PORT` in your shell rebinds the whole stack
to the wrong port, and the file that looks correct is simply not consulted.

Scrub `DATACORE_*` from the environment before running install or compose.

Run the updater from the installed bundle directory as well. Bun can load the
source checkout's `.env` from the working directory after shell variables were
unset, reintroducing development settings (including an empty Runtime image).

---

## Lifecycle traps

### Review guidance can be amended after the review task is created

`prepare_review_flow` has no `content` parameter and initially derives the review
brief from the implementation task. That does not make later guidance impossible.
A lifecycle operator can call `update_task` on the **review task** before dispatch,
preserving the existing brief and appending the new instructions. Coordinator's
dispatch uses the review task's updated summary. A front-door-only identity does
not have that update grant.

The 2026-08-28 base32 lesson's claim that there is no supported guidance channel
was too broad. In `dynamo-rework`, update event
`01a08e80-1138-767f-88fa-ee841363b0e7` at 03:25:52 UTC on September 11 appended a
400-word output budget; the 03:27:04 dispatch carried it verbatim. The task-list
summary can still show the original creation summary, so verify the dispatch
brief rather than treating that read model as proof the update was ignored.

### A worker that blocks correctly used to strand its own task

**Symptom.** A worker hits `missing_decision_readiness`, blocks rather than
bypassing Runtime — the behaviour asked of it — and the task can never run again.

**Cause, now fixed.** The documented remediation is a `task_update` carrying
`decision_ref`. That update named no status, so it fell through to
`task_update`'s `in_progress` default and moved the task out of `blocked`. Both
sit past the runnable lane so no regression guard fired, but `resume_rework_flow`
recognises `blocked` and not `in_progress`. The fix for the blocker destroyed the
escape from it.

**Do.** Avoid the situation entirely: set `decision_ref` **at task creation**, not
after. An implementation task created with it never blocks. If a task is already
blocked, `resume_rework_flow` now says plainly that recovery is a new task
carrying `rework_of` — it no longer offers a loop it cannot resume.

### A task past the runnable lane cannot come back

`created`, `assigned` and `rework` are claimable. `in_progress`, `completed`,
`blocked` and `failed` are not, and the invariant forbidding a return is
deliberate — it exists to stop silent status regressions.

Recovery is a **new task with `rework_of` set**, not a reopened one. A task left
in `created` after a failed dispatch is different: it is still in the lane and can
simply be re-dispatched.

### A completed status is not proof the work happened

Check what was produced before reporting done. A task can reach `completed` while
the repository is untouched.

---

## Evidence traps

### The evidence gate only guards some projects

`DATACORE_TASK_EVIDENCE_GATE_PROJECTS` is an allowlist. Outside it, unmet
`required_evidence` is recorded and not enforced — `missing_required_evidence`
populated while `missing_close_requirements` sits empty is the signature.

### Evidence keys are open, and mismatches are silent

The vocabulary is deliberately not closed: `diff_link`, `review_note` and others
are legitimate alongside the enumerated keys. Nothing validates a key at creation,
so requiring `command_output` and recording `command` produces a requirement that
can never be satisfied, reported as missing.

Use the same string in both places, and prefer the enumerated keys where one fits.

Coverage also accepts `<key>: <nonempty detail>`, for example
`citation_verification: 7/7 file:line references verified`. One such entry per
required key satisfies coverage without a duplicate bare key. Bare keys alone
still fail substantiation; graph- and event-backed keys still require their
verifiable backing records. Older bundles requiring exact string membership need
the coverage fix before this form works.

---

## Reading traps

### An empty brief is not an empty project

**Symptom, now fixed.** `warm_start` returns `event_count: 0` with
`layers_dropped: [L4, L3, L2, L1]` for a project full of history.

**Cause.** A default token budget too small to admit a single layer. The drop
order removed everything and reported nothing, which reads identically to an
empty project — in the tool an agent calls to orient at session start.

**Do.** On an older instance, pass `budget_tokens` explicitly and read
`layers_dropped` before believing `event_count`.

### A failure event that does not say why

**Symptom, now fixed.** `host_worker_bridge_worker_exited_without_outcome`,
"exited code=0", and nothing else.

**Cause.** The worker usually explains itself in a final record before exiting.
That text stayed in the run log and never reached Runtime, so a considered refusal
looked like a crash. In the case that prompted the fix, the worker had declined
to write an unverified claim into a tracked file — sound reasoning, discarded.

**Do.** On an older instance, read
`${DATACORE_HOME}/host-worker-bridge/runs/<agent>-<stamp>.log` before concluding
anything about a silent exit. The worker's last message is at the end.

---

## Verification traps

### A higher bundle version can restore older code

An installed hotfix is not part of an existing release archive. On September 11,
updating to the August 30 `0.1.76` tarball replaced the locally patched bridge
with older code; the 03:12 UTC dispatch failed the git trust check even though
doctor reported 26 successful checks. The version number and health checks did
not establish whether the artifact contained fix `278c5d5`.

Rebuild the tarball and its checksum from the fixed source. Verify the extracted
artifact's actual Codex worker/reviewer argv and exercise it in a non-git
workspace. A string found elsewhere in a minified file is not proof that the
dispatched command uses it.

Building a corrected image also does not replace a running container. Before
reporting a fix as deployed, compare the running service with the saved image in
the rebuilt bundle:

```sh
bun deploy/local-edition/bundle/verify-deployment.ts dist/local-edition/datacore-local-edition-0.1.76 datacore-local runtime
```

This read-only guard compares image layers, configuration, creation time, and
platform; matching version tags alone cannot pass it. A mismatch exits nonzero
with `STALE DEPLOYMENT`. Run it after installation as the deployment acceptance
check. The service argument also accepts `coordinator` or `gateway`.

### Conformance is not correctness

The subtlest failure here is not a green signal that lies. It is a check that
confirms the code does what it was designed to do, when the design is wrong.

A scoring harness reported missing measurements honestly and then excluded them
from the mean. Its self-test asserted exactly that, so it passed — and an arm that
crashed on its hardest cases would have outscored one that completed them. Two
independent verifications confirmed the behaviour matched the design. A reviewer
from a different model family, who had not seen the design, found it in one pass.

**Do.** When verifying, ask what would be true if the design were wrong, not only
whether the implementation matches it. A reviewer who has not seen your reasoning
is worth more than a second look from someone who has.
