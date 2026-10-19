// The independent code path for G6's load-bearing assertion: the same number
// /ready reports through the storage adapter must also come back from a direct
// SQL count, so the two checks share no code. See docs/operations/postgres-recovery-runbook.md
// "Verdict: the shipped read surfaces, not a successful startup".
const EVENT_COUNT_QUERY = "SELECT count(*) FROM events;";

export interface SqlCountResult {
  readonly count: number;
  readonly raw: string;
}

/** Pure parse step, split out so it is unit-testable without a live psql process. */
export function parsePsqlCount(stdout: string): number {
  const trimmed = stdout.trim();
  const count = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(count) || count < 0 || String(count) !== trimmed) {
    throw new Error(`psql did not return a plain non-negative integer count: "${stdout}"`);
  }
  return count;
}

/**
 * PGSSLROOTCERT is passed as an environment variable rather than a
 * `sslrootcert=` query param on the connection string. node-postgres (what
 * Runtime's own connection uses) rejects that query param outright -- it
 * tries to open a file literally named "system" -- so the canonical
 * DATACORE_DATABASE_URL stays clean at `sslmode=verify-full` with no
 * sslrootcert, which is what Runtime needs. psql, invoked here as a
 * separate process, gets its own requirement satisfied through the
 * environment instead of forcing a second, psql-specific URL to exist.
 */
export function fetchEventCountViaPsql(
  databaseUrl: string,
  psqlPath: string,
  sslRootCert: string,
): SqlCountResult {
  const result = Bun.spawnSync([psqlPath, databaseUrl, "-tAc", EVENT_COUNT_QUERY], {
    env: { ...process.env, PGSSLROOTCERT: sslRootCert },
  });
  const stdout = result.stdout.toString().trim();
  const stderr = result.stderr.toString().trim();
  if (!result.success) {
    throw new Error(`psql exited ${result.exitCode} counting events: ${stderr || stdout || "no output"}`);
  }
  return { count: parsePsqlCount(stdout), raw: stdout };
}
