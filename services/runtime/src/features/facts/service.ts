import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import type {
  FactListFilters,
  ProjectedFact,
  StorageAdapter,
} from "../../adapters/storage/contract.js";
import {
  normalizeBoundedInteger,
  resolveProjectScope,
} from "../shared/query.js";
import {
  filterNonSupersededDecisions,
  toDecisionProjectionInput,
} from "../decisions/supersession.js";

import { LIMIT_DEFAULT, LIMIT_MAX } from "../../platform/contracts/bounds.js";

interface ListFactsInput {
  readonly limit?: number;
  readonly project?: string;
  readonly query?: string;
  readonly tag?: string;
  readonly type?: string;
}

interface FactsResponse {
  readonly count: number;
  readonly project: string;
  readonly results: readonly ProjectedFact[];
}

function includesDecisionFacts(facts: readonly ProjectedFact[]): boolean {
  return facts.some((fact) => fact.type === "decision");
}

async function filterSupersededDecisionFacts(
  eventStore: StorageAdapter,
  projectScope: ReturnType<typeof resolveProjectScope>,
  facts: readonly ProjectedFact[],
): Promise<readonly ProjectedFact[]> {
  if (!includesDecisionFacts(facts)) {
    return facts;
  }

  const decisionIndex = await eventStore.listFacts({
    limit: LIMIT_MAX,
    projects: projectScope.projects,
    type: "decision",
  });
  const effectiveIds = new Set(
    filterNonSupersededDecisions(
      decisionIndex.map((fact) =>
        toDecisionProjectionInput(fact.factId, fact.context),
      ),
    ).map((record) => record.eventId),
  );

  return facts.filter(
    (fact) => fact.type !== "decision" || effectiveIds.has(fact.factId),
  );
}

export class FactsService {
  constructor(private readonly eventStore: StorageAdapter) {}

  async listFacts(input: ListFactsInput): Promise<FactsResponse> {
    const projectScope = resolveProjectScope(input.project);
    const limit = normalizeBoundedInteger(input.limit, {
      defaultValue: LIMIT_DEFAULT,
      maxValue: LIMIT_MAX,
      parameter: "limit",
    });
    const type = readOptionalString(input.type);
    const filters: FactListFilters = {
      limit: type === "decision" ? LIMIT_MAX : limit,
      projects: projectScope.projects,
      query: readOptionalString(input.query),
      tag: readOptionalString(input.tag),
      type,
    };

    let results: readonly ProjectedFact[] = await this.eventStore.listFacts(filters);
    results = await filterSupersededDecisionFacts(
      this.eventStore,
      projectScope,
      results,
    );

    if (type === "decision") {
      results = results.slice(0, limit);
    }

    return {
      count: results.length,
      project: projectScope.label,
      results,
    };
  }

  async rebuildProjection(): Promise<{ rebuilt: number }> {
    return this.eventStore.rebuildFactsProjection();
  }
}
