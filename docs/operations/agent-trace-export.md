# Agent trace export

How Datacore turns a project's worker runs into an evidence bundle, and — more importantly — what it
refuses to put in one.

The exporter is `packages/operator-diagnostics/src/agent-trace-bundle/`, fronted by
`scripts/agent-trace-bundle.sh`. The attribution contract it depends on is
`packages/platform-contracts/src/worker-run-metadata.ts`.

---

## The rule everything else follows

**Embedded metadata is the only attribution key.**

Agent names, filenames, timestamps, time windows, workspace paths and prose are *not* attribution.
Every one of them has been tried, and each one produced the same failure: sessions from one project
rendered as another project's evidence, in a form that reads as genuine.

If you are changing this code, that sentence is the invariant. A fallback that "just fills the gap
when metadata is missing" recreates the leak.

---

## What the bridge writes

Every worker log the host bridge spawns opens with one JSON line, before any worker output:

```json
{"type":"worker_run_metadata","schema_version":1,"project":"…","task_id":"…",
 "agent_id":"…","worker_session_id":"…","started_at":"2026-08-29T10:03:44.000Z"}
```

Optional fields: `attempt`, `executor_id`, `lease_id`.

Three properties matter:

- **Embedded, not a sidecar.** A copied log cannot be separated from its identity record.
- **First non-empty line only.** A later metadata-shaped line in worker stdout is never accepted as
  attribution, so a worker cannot reattribute its own session.
- **Filenames are not identity.** They carry a worker-session suffix and are created with the `wx`
  flag, so two same-second launches by the same agent fail before spawn instead of appending two
  sessions into one file. Filename parsing survives only as a display and legacy fallback.

The writer and the parser are held together by a round-trip test: what `workerRunMetadata()` emits
must be what `parseWorkerRunMetadata()` accepts. They previously agreed only by TypeScript shape,
which would have let a new parser constraint silently start dropping real dispatches.

---

## What the exporter ships

A log is copied into the bundle only when **both** hold:

1. its embedded metadata parses, and
2. `metadata.project` is exactly the requested project.

A trajectory cites a log only when embedded `project` **and** `task_id` both match.

Anything else is excluded and counted by reason in `manifest.json` under `run_log_selection`:

| Reason | Meaning |
| --- | --- |
| `unreadable` | the file could not be read |
| `invalid_metadata` | a first line was present but did not satisfy the contract |
| `missing_metadata` | no metadata line — a legacy log, or a worker that never wrote one |
| `other_project` | valid metadata belonging to a different project |

Excluded logs contribute a **count only**. Their names and contents never enter the bundle, because
a filename alone can disclose another project.

`invalid_metadata` and `missing_metadata` are deliberately not merged. A bridge writing broken
metadata would otherwise be indistinguishable from an ordinary legacy log, and nobody would look.

**A project-exact log whose task has no Runtime event is still shipped, marked uncited.** That is
intentional: it exposes lost-outcome work instead of hiding it, and it cannot leak across projects
because the project already matched exactly.

---

## Legacy logs are unverifiable on purpose

Any run log written before this contract has no metadata, so it is excluded as `missing_metadata`.
There is no backfill, and there should not be one — reconstructing attribution from filenames and
timestamps is precisely the bug.

The practical consequence is worth stating plainly: **an existing corpus of run logs becomes
unshippable the moment this lands.** Trajectory evidence has to come from runs performed after the
contract is in place. Plan for a re-run rather than a migration.

---

## Regeneration replaces, it does not accumulate

`agent-run-logs/` and `trajectories/` are removed and recreated on every export, so a log excluded by
a stricter pass cannot survive physically from an earlier, looser one.

Only those two exporter-owned subdirectories are removed — never the whole output directory. The
source runs directory is refused outright if it is one of them or sits inside one.

---

## Rendering rules that protect the evidence

- **Tool results join by `tool_use_id`**, not "most recent call", so parallel and out-of-order results
  attach to the call that produced them.
- **Repeat collapse includes the result and truncation state** in its signature. Identical inputs with
  changing responses are never hidden behind one `xN` count.
- **Every truncation is marked**, so an abbreviation never reads as an absence.
- **Migrated events keep their stored labels.** `runtime-events.jsonl` is never rewritten. An effective
  original type/context is used only when explicit migration metadata carries `migration_note`,
  `original_event_id`, `original_timestamp`, `original_type` and a parseable `original_context`;
  `manifest.json` retains `stored_type`/`stored_at` alongside. No verdict is ever inferred from prose.
- **One bad timestamp is not fatal.** An unparseable value renders as the stored string rather than
  throwing, so a single malformed event cannot destroy the rest of the bundle.

## `MIGRATION-GAPS.md`

Always written; **zero gaps is the healthy case**. It lists task-scoped workflow events whose preserved
context could not be joined.

Known irreparable loss: two of the three migrated Base32 review verdicts have `original_context`
truncated at exactly 4,000 characters. The JSON is invalid and the truncation deleted `task_id`,
`review_for` and `review_verdict`. Do not reconstruct "approved" or "rework" from the surrounding
prose — that evidence can demonstrate the failure but cannot be repaired into authoritative structured
evidence.

---

## Running an export

Always name the instance explicitly. The exporter exits 2 rather than guessing, because a forgotten
`--runs-dir` once shipped 54 sessions belonging to a different instance. The Runtime token needs
the `events:read` scope:

```bash
DATACORE_HOME=~/.datacore-<instance> \
  ./scripts/agent-trace-bundle.sh --project <project> \
    --runtime-url http://127.0.0.1:<port> \
    --runtime-token "$DATACORE_RUNTIME_BEARER_TOKEN" \
    --runs-dir ~/.datacore-<instance>/host-worker-bridge/runs
```

After an export, read `manifest.json` → `run_log_selection` first. `shipped: 0` with a high
`missing_metadata` count means the logs predate the contract, not that the run failed.

---

## Cost wording

The rendered trace states that per-task provider cost is not attributable, that the observed
incremental charge was `$0.00`, and that the subscription fee is real but unallocated. Do not reword
this as "the work was free" or "marginal cost is zero" — both claim an allocation the data does not
support.
