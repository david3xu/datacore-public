import {
  isPlanningLedgerStatus,
  readOptionalString as readOptionalQueryString,
  type PlanningLedgerStatus,
} from "@datacore/lifecycle-vocabulary";

import { ConfigurationError } from "../../platform/errors/index.js";
import { readJsonObject } from "../../platform/http/index.js";
import { parseOptionalIntegerQueryParameter } from "../shared/query.js";

interface ListPlanningLedgersRequest {
  readonly ledgerId?: string;
  readonly ledgerStatus?: PlanningLedgerStatus;
  readonly linkedTaskId?: string;
  readonly limit?: number;
  readonly project?: string;
}

type PlanningLedgerEventType =
  | "ledger_create"
  | "ledger_revise"
  | "ledger_link"
  | "ledger_close";

function readOptionalLedgerStatus(
  value: string | null,
): PlanningLedgerStatus | undefined {
  const normalized = readOptionalQueryString(value);
  if (!normalized) {
    return undefined;
  }

  if (!isPlanningLedgerStatus(normalized)) {
    throw new ConfigurationError(
      '"ledger_status" must be one of: open, closed, abandoned.',
      422,
      { parameter: "ledger_status", value: normalized },
    );
  }

  return normalized;
}

export function readListPlanningLedgersRequest(
  request: Request,
): ListPlanningLedgersRequest {
  const url = new URL(request.url);
  return {
    ledgerId: readOptionalQueryString(url.searchParams.get("ledger_id")),
    ledgerStatus: readOptionalLedgerStatus(url.searchParams.get("ledger_status")),
    linkedTaskId: readOptionalQueryString(url.searchParams.get("linked_task_id")),
    limit: parseOptionalIntegerQueryParameter(url.searchParams.get("limit"), "limit"),
    project: readOptionalQueryString(url.searchParams.get("project")),
  };
}

export async function readPlanningLedgerEventAppendPayload(
  request: Request,
  type: PlanningLedgerEventType,
): Promise<Record<string, unknown>> {
  const payload = await readJsonObject(request);
  if (typeof payload.type === "string" && payload.type.trim() !== type) {
    throw new ConfigurationError(`Ledger endpoint only accepts ${type}.`, 422, {
      field: "type",
      expected: type,
      value: payload.type,
    });
  }

  return { ...payload, type };
}
