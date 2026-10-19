import { jsonResponse } from "../../platform/http/index.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import type { MemoryService } from "../memory/service.js";
import { toApiEnvelope } from "../memory/handlers.js";
import {
  readListPlanningLedgersRequest,
  readPlanningLedgerEventAppendPayload,
} from "./http-parsing.js";
import type { PlanningLedgersService } from "./service.js";
import {
  toApiPlanningLedger,
  toApiPlanningLedgersResponse,
} from "./serializers.js";

async function appendLedgerEvent(
  request: Request,
  memoryService: MemoryService,
  identity: AuthenticatedRequestIdentity,
  type: "ledger_create" | "ledger_revise" | "ledger_link" | "ledger_close",
): Promise<Response> {
  const event = await memoryService.appendEvent(
    await readPlanningLedgerEventAppendPayload(request, type),
    identity,
  );
  return jsonResponse(toApiEnvelope(event), 201);
}

export async function handleListPlanningLedgers(
  request: Request,
  planningLedgersService: PlanningLedgersService,
): Promise<Response> {
  const input = readListPlanningLedgersRequest(request);

  if (input.ledgerId) {
    const ledger = await planningLedgersService.getPlanningLedger({
      ledgerId: input.ledgerId,
      project: input.project,
    });
    return jsonResponse({
      count: ledger ? 1 : 0,
      ledgers: ledger ? [toApiPlanningLedger(ledger)] : [],
      project: ledger?.project ?? input.project ?? null,
    });
  }

  return jsonResponse(
    toApiPlanningLedgersResponse(
      await planningLedgersService.listPlanningLedgers(input),
    ),
  );
}

export async function handleCreatePlanningLedger(
  request: Request,
  memoryService: MemoryService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  return appendLedgerEvent(request, memoryService, identity, "ledger_create");
}

export async function handleRevisePlanningLedger(
  request: Request,
  memoryService: MemoryService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  return appendLedgerEvent(request, memoryService, identity, "ledger_revise");
}

export async function handleLinkPlanningLedger(
  request: Request,
  memoryService: MemoryService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  return appendLedgerEvent(request, memoryService, identity, "ledger_link");
}

export async function handleClosePlanningLedger(
  request: Request,
  memoryService: MemoryService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  return appendLedgerEvent(request, memoryService, identity, "ledger_close");
}
