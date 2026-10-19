#!/usr/bin/env bun
/**
 * G6: live-database read-surface validation (docs/archive/architecture/azure-hybrid-deployment-plan.md,
 * "Gate specifications, the five that do not exist"). Proves a specific database is
 * trustworthy, which a clean Postgres startup does not: after a pg_resetwal, a server
 * can start cleanly while heap and indexes disagree (see
 * docs/operations/postgres-recovery-runbook.md).
 *
 * This proof does not start Runtime and does not choose a target. --runtime-url must
 * already point at a Runtime instance configured against the database named by
 * --database-url. Pointing a *fresh* Runtime instance at a database is itself a write,
 * because init() executes schema.sql -- that happens before this proof runs, by
 * whoever stood the instance up, and a clean no-op there is itself evidence the
 * catalog is consistent. This proof only reads.
 */
import { assertEventCountAgreement, assertEventsSurface, assertFactsSurface, assertReadySurface, assertSearchSurface, assertTasksSurface } from "./assertions";
import { parseOptions } from "./args";
import { fetchEvents, fetchFacts, fetchReady, fetchSearch, fetchTasks } from "./http";
import { fetchEventCountViaPsql } from "./sql-count";
import type { ProofOptions, SurfaceCheck } from "./types";

function printCheck(check: SurfaceCheck): void {
  console.log(`[${check.ok ? "PASS" : "FAIL"}] ${check.surface}: ${check.detail}`);
}

export async function runProof(options: ProofOptions): Promise<number> {
  const checks: SurfaceCheck[] = [];

  const readyResult = await fetchReady(options.runtimeUrl, options.token);
  const ready = assertReadySurface(readyResult.status, readyResult.body);
  checks.push(ready.check);

  const sql = fetchEventCountViaPsql(options.databaseUrl, options.psqlPath, options.psqlSslRootCert);
  console.log(`[INFO] direct SQL event count: ${sql.count}`);

  if (ready.eventCount !== null) {
    checks.push(assertEventCountAgreement(sql.count, ready.eventCount));
  }

  const [eventsResult, searchResult, factsResult, tasksResult] = await Promise.all([
    fetchEvents(options.runtimeUrl, options.token, options.project),
    fetchSearch(options.runtimeUrl, options.token, options.project, options.searchQuery),
    fetchFacts(options.runtimeUrl, options.token, options.project),
    fetchTasks(options.runtimeUrl, options.token, options.project),
  ]);

  checks.push(assertEventsSurface(eventsResult.status, eventsResult.body));
  checks.push(assertSearchSurface(searchResult.status, searchResult.body));
  checks.push(assertFactsSurface(factsResult.status, factsResult.body));
  checks.push(assertTasksSurface(tasksResult.status, tasksResult.body));

  for (const check of checks) {
    printCheck(check);
  }

  const failed = checks.filter((check) => !check.ok);
  if (failed.length > 0) {
    console.error(`\n${failed.length} of ${checks.length} checks failed.`);
    return 1;
  }
  console.log(`\nAll ${checks.length} checks passed.`);
  return 0;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  try {
    const options = parseOptions(argv);
    return await runProof(options);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) {
  process.exit(await main());
}
