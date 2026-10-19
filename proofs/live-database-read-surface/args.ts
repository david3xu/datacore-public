import type { ProofOptions } from "./types";

// Named so this module has no inline literal env-var names. DATACORE_RUNTIME_URL
// and DATACORE_DATABASE_URL are the same names the rest of the platform already
// uses for these two concepts (see docs/archive/architecture/azure-hybrid-deployment-plan.md
// "Client reachability", and DATACORE_DATABASE_URL in services/runtime's own
// config) -- reusing them means "repoint at the hosted target" is a configuration
// change, not a different set of flags.
const RUNTIME_URL_VAR = "DATACORE_RUNTIME_URL";
const TOKEN_VAR = "DATACORE_TOKEN";
const DATABASE_URL_VAR = "DATACORE_DATABASE_URL";
const PROOF_PROJECT_VAR = "DATACORE_PROOF_PROJECT";
const PROOF_SEARCH_QUERY_VAR = "DATACORE_PROOF_SEARCH_QUERY";
const PROOF_PSQL_PATH_VAR = "DATACORE_PROOF_PSQL_PATH";
const PROOF_PSQL_SSLROOTCERT_VAR = "DATACORE_PROOF_PSQL_SSLROOTCERT";

const DEFAULT_PROJECT = "*";
const DEFAULT_SEARCH_QUERY = "task";
const DEFAULT_PSQL_PATH = "psql";
// libpq's own keyword for "use this host's trusted CA store", not a network
// literal. Overridable for environments whose psql has no system CA store
// covering the target (e.g. a minimal container image).
const DEFAULT_PSQL_SSLROOTCERT = "system";

function readArg(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  if (i === -1) return undefined;
  const v = argv[i + 1];
  if (!v || v.startsWith("--")) throw new Error(`${name} requires a value.`);
  return v;
}

export function parseOptions(argv: readonly string[]): ProofOptions {
  const runtimeUrl = readArg(argv, "--runtime-url") ?? process.env[RUNTIME_URL_VAR];
  const token = readArg(argv, "--token") ?? process.env[TOKEN_VAR];
  const databaseUrl = readArg(argv, "--database-url") ?? process.env[DATABASE_URL_VAR];
  const project = readArg(argv, "--project") ?? process.env[PROOF_PROJECT_VAR] ?? DEFAULT_PROJECT;
  const searchQuery =
    readArg(argv, "--search-query") ?? process.env[PROOF_SEARCH_QUERY_VAR] ?? DEFAULT_SEARCH_QUERY;
  const psqlPath = readArg(argv, "--psql-path") ?? process.env[PROOF_PSQL_PATH_VAR] ?? DEFAULT_PSQL_PATH;
  const psqlSslRootCert =
    readArg(argv, "--psql-sslrootcert") ?? process.env[PROOF_PSQL_SSLROOTCERT_VAR] ?? DEFAULT_PSQL_SSLROOTCERT;

  if (!runtimeUrl) {
    throw new Error(
      `--runtime-url or ${RUNTIME_URL_VAR} is required. It must point at a Runtime instance ` +
        "already configured against the target database -- this proof does not start Runtime itself.",
    );
  }
  if (!token) {
    throw new Error(`--token or ${TOKEN_VAR} is required to read the authenticated /api/v1 surfaces.`);
  }
  if (!databaseUrl) {
    throw new Error(
      `--database-url or ${DATABASE_URL_VAR} is required and must be the exact connection string ` +
        "the Runtime instance above is configured with, reachable via psql from wherever this proof runs.",
    );
  }

  return { databaseUrl, project, psqlPath, psqlSslRootCert, runtimeUrl, searchQuery, token };
}
