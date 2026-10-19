#!/usr/bin/env bun
/**
 * Thin shell over `appendWorkerSessionEventMain` from
 * `@datacore/worker-runtime`. The host worker bridge's wrapper script
 * invokes this helper from its cleanup trap when an
 * `external_session_id` is known (i.e., a resumed session — for a new
 * session the bridge never sees the codex thread id, so the close
 * event has to be written by the worker itself via the prompt's
 * session-capture step; that remains the only writer for new
 * sessions today).
 *
 * This file deliberately mirrors `update-worker-presence.ts` so the
 * bridge's wrapper-generation pattern (single configurable helper
 * path, invoked via `bun <path> <args>`) stays uniform across the
 * presence-side and session-side trap handlers. The actual event-
 * write logic lives in `packages/worker-runtime` so there is a single
 * canonical implementation of "append a worker_session event to
 * Runtime" across the codebase — this file is the dispatch boundary,
 * not the writer.
 *
 * Exit code is whatever the CLI returns; the caller treats this as
 * best-effort (`|| true` in the trap) so a Runtime outage during
 * cleanup never blocks worker process exit.
 */
import { appendWorkerSessionEventMain } from "@datacore/worker-runtime";

if (import.meta.main) {
  process.exit(await appendWorkerSessionEventMain());
}
