CREATE TABLE IF NOT EXISTS events (
  event_id uuid PRIMARY KEY,
  timestamp timestamptz NOT NULL,
  project text NOT NULL,
  source text NOT NULL,
  type text NOT NULL,
  content text NOT NULL,
  context jsonb,
  search_document tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(content, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(source, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(type, '')), 'C')
  ) STORED
);

CREATE INDEX IF NOT EXISTS events_project_timestamp_idx
  ON events (project, timestamp DESC);

CREATE INDEX IF NOT EXISTS events_project_type_timestamp_idx
  ON events (project, type, timestamp DESC);

CREATE INDEX IF NOT EXISTS events_project_source_timestamp_idx
  ON events (project, source, timestamp DESC);

CREATE INDEX IF NOT EXISTS events_search_document_idx
  ON events USING GIN (search_document);

CREATE INDEX IF NOT EXISTS events_task_latest_idx
  ON events (project, ((context->>'task_id')), timestamp DESC, event_id DESC)
  WHERE type LIKE 'task_%' AND context ? 'task_id';

CREATE OR REPLACE FUNCTION datacore_prevent_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('datacore.allow_event_mutation', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;

    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'events is append-only; % is not allowed', TG_OP
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS events_append_only_guard ON events;

CREATE TRIGGER events_append_only_guard
BEFORE UPDATE OR DELETE ON events
FOR EACH ROW
EXECUTE FUNCTION datacore_prevent_event_mutation();

CREATE TABLE IF NOT EXISTS projected_facts (
  fact_id uuid PRIMARY KEY,
  source_event_id uuid NOT NULL UNIQUE REFERENCES events(event_id),
  timestamp timestamptz NOT NULL,
  project text NOT NULL,
  source text NOT NULL,
  type text NOT NULL,
  summary text NOT NULL,
  tags text[] NOT NULL DEFAULT '{}',
  context jsonb
);

ALTER TABLE projected_facts
  DROP CONSTRAINT IF EXISTS projected_facts_source_event_id_fkey;

ALTER TABLE projected_facts
  ADD CONSTRAINT projected_facts_source_event_id_fkey
  FOREIGN KEY (source_event_id)
  REFERENCES events(event_id);

CREATE INDEX IF NOT EXISTS projected_facts_project_timestamp_idx
  ON projected_facts (project, timestamp DESC);

CREATE INDEX IF NOT EXISTS projected_facts_project_type_timestamp_idx
  ON projected_facts (project, type, timestamp DESC);

CREATE INDEX IF NOT EXISTS projected_facts_project_source_timestamp_idx
  ON projected_facts (project, source, timestamp DESC);

CREATE INDEX IF NOT EXISTS projected_facts_tags_idx
  ON projected_facts USING GIN (tags);

CREATE TABLE IF NOT EXISTS agents (
  id bigserial PRIMARY KEY,
  agent_id text NOT NULL,
  token_digest text NOT NULL UNIQUE,
  digest_version integer NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

-- Token lifecycle part C (2026-09-25). Nullable, so every existing row, and
-- every token minted without a lifetime, never expires. This file is applied
-- at every start-up, so the column is added once and the statement is then a
-- no-op.
ALTER TABLE agents
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS agents_active_agent_id_idx
  ON agents (agent_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS agents_created_at_idx
  ON agents (created_at DESC);

-- Credential-lifecycle audit model.
--   * One physical row per (agent_id, token issuance).
--   * The partial unique index agents_active_agent_id_idx guarantees AT MOST
--     ONE row per agent_id with revoked_at IS NULL — that row is the current
--     active credential for that identity.
--   * Past credentials remain as rows with revoked_at IS NOT NULL so the
--     system can audit which token issued which session, when X was rotated,
--     and whether anything authenticated during a leak window.
--   * Application code reads active credentials via listAgents(includeRevoked
--     = false) (the default). Operators querying directly via psql should use
--     the current_agents view below to avoid being confused by audit rows.
COMMENT ON TABLE agents IS
  'Credential lifecycle table. One active row per agent_id (enforced by '
  'agents_active_agent_id_idx); revoked rows are retained for audit. Use '
  'the current_agents view for active-only queries.';

CREATE OR REPLACE VIEW current_agents AS
  SELECT id, agent_id, token_digest, digest_version, scopes, created_at
    FROM agents
   WHERE revoked_at IS NULL;

COMMENT ON VIEW current_agents IS
  'Active credentials only (revoked_at IS NULL). One row per agent_id. '
  'For audit history, query the agents table directly.';


CREATE TABLE IF NOT EXISTS task_leases (
  id bigserial PRIMARY KEY,
  project text NOT NULL,
  task_id text NOT NULL,
  claimant_agent_id text NOT NULL,
  lease_id uuid NOT NULL UNIQUE,
  task_type text,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  released_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS task_leases_project_task_id_idx
  ON task_leases (project, task_id);

CREATE INDEX IF NOT EXISTS task_leases_claimant_idx
  ON task_leases (claimant_agent_id, claimed_at DESC);

CREATE INDEX IF NOT EXISTS task_leases_expires_at_idx
  ON task_leases (expires_at);

-- Executor capability projection (ADR 0026, superseding the filesystem
-- transport in ADR 0021 section 2). Current state, not an append-only log:
-- one row per publishing Coordinator identity, replaced on republish.
--
-- Keyed on coordinator_agent_id alone, NOT on project. The projection is a
-- per-Coordinator assertion and its capability entries carry project matchers
-- inside the payload, so project is not a dimension of this row. Shape and
-- conventions follow task_leases; the uniqueness dimension deliberately does
-- not. Single-instance Coordinator is a standing plan exclusion.
CREATE TABLE IF NOT EXISTS executor_capability_projections (
  id bigserial PRIMARY KEY,
  coordinator_agent_id text NOT NULL,
  projection_version bigint NOT NULL DEFAULT 1,
  contract text NOT NULL,
  generated_at timestamptz NOT NULL,
  stored_at timestamptz NOT NULL DEFAULT now(),
  capability_count integer NOT NULL,
  projection jsonb NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS executor_capability_projections_agent_idx
  ON executor_capability_projections (coordinator_agent_id);

CREATE INDEX IF NOT EXISTS executor_capability_projections_stored_at_idx
  ON executor_capability_projections (stored_at DESC);

-- Worker fleet state (ADR 0028). Registry, presence, and project-to-workspace
-- mapping, each published by the host-side component that owns the fact and read
-- by the gates that consume it. Current state, not an append-only log: one row
-- per (kind, publisher identity), replaced on republish.
--
-- Presence is deliberately NOT event-sourced, unlike almost everything else this
-- Runtime stores. It is overwrite traffic at one write per worker per heartbeat
-- interval, and only the newest value is ever read, against a staleness window
-- that discards anything older. The history has no readers, so writing it would
-- buy nothing. See ADR 0028's alternatives section.
--
-- kind is text rather than an enum so a new fleet fact does not require a
-- migration to land alongside the code that publishes it. The accepted values
-- are constrained at the API boundary, where a rejection is observable, rather
-- than by the column, where it would surface as a write failure inside a
-- heartbeat nobody is watching.
CREATE TABLE IF NOT EXISTS worker_fleet_state (
  id bigserial PRIMARY KEY,
  kind text NOT NULL,
  publisher_agent_id text NOT NULL,
  state_version bigint NOT NULL DEFAULT 1,
  contract text NOT NULL,
  generated_at timestamptz NOT NULL,
  stored_at timestamptz NOT NULL DEFAULT now(),
  entry_count integer NOT NULL,
  payload jsonb NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS worker_fleet_state_kind_publisher_idx
  ON worker_fleet_state (kind, publisher_agent_id);

CREATE INDEX IF NOT EXISTS worker_fleet_state_kind_stored_at_idx
  ON worker_fleet_state (kind, stored_at DESC);

-- Dispatch intent claims (ADR 0027). The host worker bridge takes an exclusive
-- claim before spawning a worker, so a second poll cycle cannot spawn the same
-- intent twice.
--
-- FAIL CLOSED BY OMISSION: there is deliberately no `released_at` column and no
-- release path, unlike task_leases. A claim is permanent. An expired claim does
-- NOT become re-spawnable; it becomes visible to an operator. Automatic re-claim
-- is the only route to a double spawn, and double-spawning two workers against
-- one live git worktree corrupts state a human must then untangle, which is worse
-- than a missed dispatch that leaves a task visibly unstarted.
--
-- intent_id is text rather than uuid because it is read out of caller-supplied
-- jsonb. The published schema constrains it to a uuid, but casting untrusted
-- jsonb to uuid inside the poll query would let one malformed row break polling
-- for every intent.
CREATE TABLE IF NOT EXISTS dispatch_intent_claims (
  id bigserial PRIMARY KEY,
  project text NOT NULL,
  intent_id text NOT NULL,
  claimant_agent_id text NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  spawn_attempted_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS dispatch_intent_claims_intent_idx
  ON dispatch_intent_claims (intent_id);

CREATE INDEX IF NOT EXISTS dispatch_intent_claims_expires_at_idx
  ON dispatch_intent_claims (expires_at);

CREATE INDEX IF NOT EXISTS events_dispatch_intent_idx
  ON events (project, ((context->>'intent_id')), timestamp)
  WHERE type = 'coordination_dispatch_requested' AND context ? 'intent_id';
