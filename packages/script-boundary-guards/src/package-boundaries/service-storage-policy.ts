import { runtimeClientServiceSourceRoots } from "./runtime-client-policy";

export const serviceLifecycleStorageSourceRoots = runtimeClientServiceSourceRoots;

export const allowedServiceFilesystemStorageFiles = new Set([
  "services/coordinator/src/executor/projection.ts",
]);

export const forbiddenServiceDatabaseStoragePatterns = [
  {
    pattern: /\b(?:from\s+|import\s*\(|require\s*\()["'](?:node:sqlite|bun:sqlite|sqlite|sqlite3|better-sqlite3|pg|postgres|drizzle-orm|kysely|knex|@prisma\/client)["']/u,
    message: "Coordinator/Gateway must not import database adapters; Runtime owns persistent lifecycle/task truth",
  },
  {
    pattern: /\bnew\s+Database\s*\(/u,
    message: "Coordinator/Gateway must not open local database clients for lifecycle/task truth",
  },
  {
    pattern: /\b(?:CREATE|INSERT|UPDATE|DELETE)\s+(?:TABLE\s+)?(?:tasks?|task_events?|events?|coordination_|gateway_)/iu,
    message: "Coordinator/Gateway must not own lifecycle/task SQL persistence",
  },
] as const;

export const forbiddenServiceFilesystemStoragePattern =
  /\b(?:writeFileSync|appendFileSync|createWriteStream|mkdirSync|renameSync|rmSync|writeFile|appendFile|mkdir|rename|rm)\s*\(/u;
