# Postgres Recovery Runbook

Last updated: 2026-08-09

Written from the 2026-08-09 incident rather than from theory. Every command here
was executed; every trap listed was actually hit. Where a hypothesis turned out
wrong it is recorded as wrong, because three plausible diagnoses were falsified
during the real recovery and re-walking them costs hours.

## Use this when

Runtime cannot complete `init()` and Postgres is crash-looping with any of:

* `PANIC: could not locate a valid checkpoint record`
* `invalid resource manager ID <n> at <LSN>`
* `performing immediate shutdown because data directory lock file is invalid`
* `cache lookup failed for index <oid>` on a table that used to work
* `query to get data of sequence "<name>" returned 0 rows (expected 1)`

The last two appear **after** an apparently successful recovery and are the ones
most likely to be mistaken for a fresh problem.

## First, and before any diagnosis

1. **Stop the crash loop.** `docker stop` the container. A looping Postgres keeps
   touching the data directory while you think.
2. **Commit outstanding git work.** Deliverables live on the filesystem, not in
   Postgres. In the incident, roughly sixty files of uncommitted work sat next to
   a database under recovery. Committing is zero risk and removes the worst
   outcome from the table.
3. **Take a byte-level copy before anything else.** Every later step operates on
   the copy, never the original.

```sh
cp -a "$DATACORE_HOME/postgres" "$DATACORE_HOME/postgres.corrupted-$(date -u +%Y%m%d)"
```

On APFS, `du -sh` will disagree between original and copy because of clonefile
accounting. That is not evidence of a bad copy. Compare file counts and a
full-tree checksum instead; in the incident sizes read 238M against 223M while
content was byte-for-byte identical.

## Diagnose read-only before writing anything

### Control file

```sh
pg_controldata "$DATACORE_HOME/postgres.corrupted-<date>"
cat "$DATACORE_HOME/postgres.corrupted-<date>/PG_VERSION"
```

Read two things carefully.

**`Latest checkpoint location` equal to `Latest checkpoint's REDO location`** is
the signature of a *shutdown* checkpoint, not a running one. Together with state
`shut down` it means some process exited cleanly and wrote that checkpoint. If
your original crashed, that control file belongs to a **different** process, and
none of its counters describe your data.

**`pg_control last modified`** against the postgres log. If it matches the moment
an unexpected process shut down, the control file is that process's bookkeeping
laid over your history.

### WAL, still read-only

```sh
docker run --rm -v "$DATACORE_HOME/postgres.corrupted-<date>:/data" \
  postgres:<major>-alpine pg_waldump -p /data/pg_wal <segment>
```

Record the highest XID observed and where readable records stop. `invalid record
length ... got 0` is **zeroed, never-written space**, which is the natural end of
a log, not a corruption boundary.

Check whether the control file's REDO location is a record boundary at all. In
the incident it was not: it fell mid-payload inside a 5621-byte COMMIT record's
catcache invalidation list. Recovery began reading invalidation bytes as a record
header, which is the entire explanation for `invalid resource manager ID 78`. The
WAL was intact.

## Trap 1: client tool major version

```sh
pg_resetwal --version   # host binary
cat .../PG_VERSION      # data directory
```

A Homebrew `pg_resetwal` at 17.9 against a version 16 directory will refuse or
misbehave. Use the matching image binary, and prefer it for `pg_controldata` too
so every reading is like for like.

## Trap 2: `pg_resetwal` preserves stale counters silently

This is the sharpest trap in the whole procedure and it contradicts the tool's
reputation.

```sh
docker run --rm -v "<copy>:/data" postgres:<major>-alpine pg_resetwal -n /data
```

In the incident the dry run proposed changing **exactly one value**, the first log
segment. `NextXID`, `NextOID`, `NextMultiXactId`, `NextMultiOffset` and
`oldestXID` were all absent from the change list, meaning a plain run would have
kept every one of the stray process's values, including a `NextXID` already
proven wrong by WAL evidence.

`pg_resetwal` is closer to "keep the corrupted control file and move the WAL
pointer" than to "rebuild the control file".

**Cross-check each counter against `pg_waldump` and override only what the WAL
contradicts.** Overshooting XID space is free; reusing XIDs corrupts row
visibility silently.

```sh
docker run --rm -v "<copy>:/data" postgres:<major>-alpine pg_resetwal -x <well above observed> /data
```

Leave a counter alone when it errs safe. `oldestXID` **below** everything observed
makes wraparound protection more conservative, so it needs no override.

The image runs as uid 70 and will rewrite ownership on the copy. Cosmetic, but
fix it before a host-side read or it looks like new damage.

## The named diagnostic: catalog index versus heap divergence

After a reset, Postgres can start cleanly and still fail every real query with
`cache lookup failed for index <oid>`, while a direct `SELECT` finds the row.
That gap is the diagnosis, and this test isolates it:

```sql
-- default planner prefers a seq scan on tiny catalogs
SELECT * FROM pg_index WHERE indexrelid = <oid>;   -- row FOUND

SET enable_seqscan = off;                          -- forces the index path
SELECT * FROM pg_index WHERE indexrelid = <oid>;   -- ZERO ROWS
```

A disagreement means the **heap tuple survived and the system index entry did
not**. Internal syscache lookups always take the index path, which is why real
queries fail 100% of the time while a naive read looks clean.

Enumerate the scope rather than finding objects one at a time:

```sql
SELECT indexrelid FROM pg_index WHERE indexrelid NOT IN (SELECT oid FROM pg_class);
```

### Repair

```sql
REINDEX SYSTEM <database>;
```

Safe by construction: **`REINDEX` reads the heap as truth and rebuilds the index
from it**, and the heap is the side that survived. It is the inverse of
`pg_resetwal` and cannot lose data here.

Use `REINDEX SYSTEM`, not `REINDEX TABLE pg_index`. A DDL transaction inserts into
`pg_class`, `pg_attribute`, `pg_type`, `pg_depend`, `pg_constraint` and `pg_index`,
and index survival is per-relation. Testing one and repairing one leaves the rest.

Acceptance: re-run the differential test on every affected oid. `enable_seqscan =
off` must return a row. "No error" is not the criterion.

## Partially created objects: sequences and tables

The same divergence hits sequences, surfacing only when something reads them:

```
pg_dump: error: query to get data of sequence "<name>" returned 0 rows (expected 1)
```

`--exclude-table` does **not** skip a sequence; sequences are dumped as dependent
objects regardless of whether their owning table is excluded.

If the affected tables are empty and regenerable, do not patch individual
sequences. Drop the whole set and let the schema rebuild it:

```sql
DROP TABLE <table>, <table> CASCADE;   -- takes sequences, indexes, TOAST
```

Then restart Runtime so `init()` re-executes `schema.sql`. A clean `DROP CASCADE`
is also evidence the damage does not reach beyond that transaction's own objects.

### Why the schema does not self-heal this

`init()` runs `schema.sql` on every boot and it is `CREATE TABLE IF NOT EXISTS`
and `CREATE INDEX IF NOT EXISTS` throughout. That self-heals a **missing** object
and **cannot repair a partially created one**, because `IF NOT EXISTS` resolves
through the same broken catalog path and skips. Runtime's self-healing schema is
blind to the failure mode most likely to follow a crash during its own DDL.

## Verdict: the shipped read surfaces, not a successful startup

After `pg_resetwal` a server can start cleanly while heap and indexes disagree.
Startup proves nothing.

**Do not use `bun run backup-restore-proof` for this.** It boots its own isolated
compose stack, seeds synthetic data, and generates its own connection string. It
validates the backup mechanism in general and cannot be pointed at an existing
database.

Instead, point a Runtime instance at the recovered copy and exercise the real
surfaces:

```sh
DATACORE_DATABASE_URL=postgres://...@127.0.0.1:<throwaway port>/datacore \
  <runtime> &
curl -s localhost:<port>/ready                 # event_count via the storage adapter
curl -s localhost:<port>/api/v1/events
curl -s localhost:<port>/api/v1/search?q=...
curl -s localhost:<port>/api/v1/facts
curl -s localhost:<port>/api/v1/tasks
```

`/ready`'s `event_count` is the strongest single check, because it reaches the
same number through a different code path than `psql`.

Note that pointing Runtime at the copy **is a write**: `init()` executes
`schema.sql`. After `REINDEX SYSTEM` it should no-op cleanly, and a clean no-op is
itself confirmation the catalog is consistent again.

## Promotion

Promote the validated copy. Do **not** reset the original.

The copy's recovery is proven; applying the same steps to the original produces a
second database whose recovery is presumed by analogy, and destroys the only
pre-recovery forensic record. `pg_resetwal` is irreversible.

```sh
mv "$DATACORE_HOME/postgres"        "$DATACORE_HOME/postgres.pre-recovery-<date>"
mv "$DATACORE_HOME/postgres.<copy>" "$DATACORE_HOME/postgres"
```

Tear down any throwaway container holding the directory first, fix uid 70
ownership, and restart with the project name pinned:

```sh
docker compose -p datacore-local up -d
```

**Take a backup immediately after promotion and before any real work.** At that
moment a validated database exists with no backup of the validated state.

## Root cause and the durable fix

The trigger is `docker compose up -d` **without** `-p datacore-local`. Compose
derives the project name from the directory basename, produces a second project,
and bind-mounts the same host data directory. Separate PID namespaces mean the
second Postgres cannot see the first's lock as live, judges it stale, and starts:
`performing immediate shutdown because data directory lock file is invalid`
appears in the log and it proceeds anyway.

The enabler is `${DATACORE_HOME}/postgres` being a **host bind mount** in
`deploy/local-edition/docker-compose.yml`. With a named volume, Compose prefixes
by project name, so a stray project creates its own empty volume and touches
nothing.

Pinning `-p` prevents the mistake. A named volume makes it harmless. This fired
twice, on 2026-08-07 and 2026-08-09, so the second is worth having.

### Migrating the data directory to a named volume

**Not applied in `docker-compose.yml`, deliberately.** Editing that file makes the
change live on the next `docker compose up -d`, and the new volume starts empty, so
a routine command would bring up a Postgres with no data. That is the same shape of
hazard as the incident itself. Applying this stays a deliberate act with a chosen
window.

The change is one line. Current:

```yaml
    volumes:
      - "${DATACORE_HOME}/postgres:/var/lib/postgresql/data"
```

Target:

```yaml
    volumes:
      - "datacore-postgres-data:/var/lib/postgresql/data"
```

plus a top-level `volumes:` block declaring `datacore-postgres-data:`. Compose
prefixes named volumes by project name, so a stray project gets its own empty
volume and cannot reach this one.

Procedure, in order. Do not skip step 1.

1. **Take a verified backup first.** `./backup-datacore-db.sh` and confirm it exits
   0, meaning the restore verification passed. This procedure moves the only copy of
   the live data.
2. Stop the stack: `docker compose -p datacore-local down`.
3. Create the volume: `docker volume create datacore-local_datacore-postgres-data`.
   Note the project prefix; Compose will look for exactly that name.
4. Copy the data in, using a container so ownership lands as Postgres expects:

   ```sh
   docker run --rm \
     -v "$DATACORE_HOME/postgres:/from:ro" \
     -v datacore-local_datacore-postgres-data:/to \
     alpine sh -c 'cd /from && cp -a . /to/'
   ```

5. Apply the compose edit above.
6. Start pinned: `docker compose -p datacore-local up -d`.
7. **Verify with G6, not with a successful startup.** Point Runtime at it and check
   `/ready`'s `event_count` against the count you recorded in step 1, then exercise
   the read surfaces. See the validation section above.
8. Keep `$DATACORE_HOME/postgres` on disk as the rollback until step 7 passes. Roll
   back by reverting the compose edit; the old bind mount is still intact.

After this lands, `$DATACORE_HOME/postgres` is no longer the live data path, and
`backup-datacore-local.sh`'s `collectBackupPaths` needs checking, because it
collects host paths and the database will no longer be among them. That is a real
follow-on rather than a detail: the cold whole-install backup would otherwise
silently stop capturing the database.

The August 2026 hybrid plan proposed moving Postgres to Azure. Azure-hosted
DataCore is now the active setup on the operator machine; this Local Edition
recovery procedure remains relevant to installs that run Postgres locally.
Use `infra/README.md` and the current deployment record in
`docs/architecture/codebase-remediation-plan.md` for hosted setup and status.

**The absence of a scheduled, restore-verified backup is the real defect.** The
trigger cost thirty seconds; the newest backup on the host was eight weeks old,
`archive_mode` was `off` so there was no point-in-time path, and the tooling to
take backups already existed and was simply never scheduled. The two files that
did exist were named for one-off events, `prevm` and `predeploy`, which is the
signature of a manual habit rather than a schedule.

## Falsified hypotheses, recorded so they are not re-walked

| Hypothesis | Why it was wrong |
| --- | --- |
| `invalid resource manager ID 78` means the WAL is corrupted garbage, expect large loss | The LSN was mid-payload inside a valid COMMIT record. WAL was intact and loss was zero. |
| Orphaned `pg_index` row pointing at a vanished `pg_class` OID; fix by deleting the orphan | `pg_class` row was present and correct, and zero orphans existed. Deleting would have destroyed the one durable copy of good catalog data. |
| `backup-restore-proof` validates a recovered or hosted database | It boots its own stack and seeds synthetic data. It cannot be pointed at an existing database. |

All three were reasoning from a name or a partial read rather than from the
bytes. The correct diagnosis came from the differential `enable_seqscan` test.

**Working note for this codebase: the capability usually already exists and is
unwired.** That was true of the backup tooling here, of the doc-command guard, and
of thirteen of eighteen executable gates in the migration plan. Look before
building.

## Related

* `deploy/local-edition/backup-datacore-local.sh` and `restore-datacore-local.sh`
  are the existing backup and restore tools
* `deploy/local-edition/launchd/` holds the agent install pattern
* `docs/archive/architecture/azure-hybrid-deployment-plan.md` preserves the
  historical migration design; it is not current deployment status
