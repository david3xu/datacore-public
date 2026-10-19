// Maps worker identities to official CLIs; binary lookup is shared tooling.
import { homedir } from "node:os";
import { join } from "node:path";
import {
  AI_WORKER_CATALOG,
  findAiWorkerByAgentFamily,
  type AiWorkerCatalogEntry,
} from "@datacore/platform-contracts/ai-worker-catalog";
import { resolveCommandCandidates, shellQuote } from "@datacore/workspace-tooling/resolve-binary";

export { shellQuote };

export function resolveCommand(...candidates: readonly string[]): string | undefined {
  return resolveCommandCandidates(candidates, { searchEnvironmentPath: false });
}

function workerIdentityParts(agentId: string): { readonly alias: string; readonly family: string } {
  if (!agentId.includes("@")) {
    throw new Error(`agent_id missing '@' separator: ${JSON.stringify(agentId)}`);
  }
  const [rawFamily, rawAlias] = agentId.split("@", 2);
  const family = rawFamily.trim();
  const alias = rawAlias.trim();
  if (!family || !alias) {
    throw new Error(`agent_id has empty family or alias: ${JSON.stringify(agentId)}`);
  }

  return { alias, family };
}

export interface ResolvedWorkerIdentity {
  readonly family: string;
  readonly modelAlias: string;
  readonly tool: string;
}

/** Resolve family metadata only; the selected CLI builder validates its model alias. */
export function catalogWorkerForAgentId(agentId: string): AiWorkerCatalogEntry | undefined {
  try {
    return findAiWorkerByAgentFamily(workerIdentityParts(agentId).family);
  } catch {
    return undefined;
  }
}

interface CatalogWorkerModel {
  readonly cli: string;
  readonly family: string;
  readonly modelAlias: string;
}

/** Require a catalog-backed family/model pair before building a native CLI command. */
export function requireCatalogWorkerModel(
  agentId: string,
  expectedCli: string,
  cliName: string,
): CatalogWorkerModel {
  const { alias: modelAlias, family } = workerIdentityParts(agentId);
  const worker = findAiWorkerByAgentFamily(family);
  if (!worker || worker.cli !== expectedCli) {
    throw new Error(
      `Unsupported ${cliName} model alias ${JSON.stringify(modelAlias)} in agent_id ${JSON.stringify(agentId)}; family ${JSON.stringify(family)} is not registered for ${cliName}.`,
    );
  }
  if (!worker.modelAliases.includes(modelAlias)) {
    throw new Error(
      `Unsupported ${cliName} model alias ${JSON.stringify(modelAlias)} in agent_id ${JSON.stringify(agentId)}; allowed: ${worker.modelAliases.join(", ")}.`,
    );
  }
  return { cli: worker.cli, family, modelAlias };
}

export function isCatalogModelAliasForCli(modelAlias: string, cli: string): boolean {
  return AI_WORKER_CATALOG.some(
    (worker) => worker.cli === cli && worker.modelAliases.some((alias) => alias === modelAlias),
  );
}

export function resolveWorkerIdentity(agentId: string): ResolvedWorkerIdentity {
  const { alias: modelAlias, family } = workerIdentityParts(agentId);
  const catalogEntry = findAiWorkerByAgentFamily(family);
  if (catalogEntry) {
    return { family, modelAlias, tool: catalogEntry.cli };
  }
  const provider = modelAlias.includes("-") ? modelAlias.split("-", 1)[0] : "";
  const tool = provider ? `${family}-${provider}` : family;
  return { family, modelAlias, tool };
}

export function resolveWorkerBinary(family: string, tool: string): string | undefined {
  const familyUpper = family.toUpperCase().replaceAll("-", "_");
  const toolUpper = tool.toUpperCase().replaceAll("-", "_");
  return resolveCommandCandidates([
    process.env[`DATACORE_${toolUpper}_BIN`] || "",
    process.env[`DATACORE_${familyUpper}_BIN`] || "",
    join(homedir(), "bin", tool),
    tool,
  ], { searchEnvironmentPath: false });
}
