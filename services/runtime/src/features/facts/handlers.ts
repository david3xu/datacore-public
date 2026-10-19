import { jsonResponse } from "../../platform/http/index.js";
import type { ProjectedFact } from "../../adapters/storage/contract.js";
import { parseOptionalIntegerQueryParameter } from "../shared/query.js";
import type { FactsService } from "./service.js";

export function toApiFact(fact: ProjectedFact): Record<string, unknown> {
  return {
    context: fact.context,
    fact_id: fact.factId,
    project: fact.project,
    source: fact.source,
    source_event_id: fact.sourceEventId,
    summary: fact.summary,
    tags: [...fact.tags],
    timestamp: fact.timestamp,
    type: fact.type,
  };
}

export async function handleListFacts(
  request: Request,
  factsService: FactsService,
): Promise<Response> {
  const url = new URL(request.url);
  const facts = await factsService.listFacts({
    limit: parseOptionalIntegerQueryParameter(
      url.searchParams.get("limit"),
      "limit",
    ),
    project: url.searchParams.get("project") ?? undefined,
    query: url.searchParams.get("q") ?? undefined,
    tag: url.searchParams.get("tag") ?? undefined,
    type: url.searchParams.get("type") ?? undefined,
  });

  return jsonResponse({
    count: facts.count,
    facts: facts.results.map(toApiFact),
    project: facts.project,
  });
}

export async function handleRebuildFactsProjection(
  factsService: FactsService,
): Promise<Response> {
  const result = await factsService.rebuildProjection();
  return jsonResponse(result);
}
