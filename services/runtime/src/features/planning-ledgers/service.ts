import {
  isPlanningLedgerItemStatus,
  PLANNING_LEDGER_EVENT_TYPES,
  readOptionalString,
  type PlanningLedgerItemStatus,
  type PlanningLedgerStatus,
} from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-contracts/json";

import type { StorageAdapter } from "../../adapters/storage/contract.js";
import { LIMIT_DEFAULT, LIMIT_MAX } from "../../platform/contracts/bounds.js";
import { ConfigurationError } from "../../platform/errors/index.js";
import type { StoredEvent } from "../../platform/events/envelope.js";
import { normalizeBoundedInteger } from "../shared/query.js";
import {
  compareEventsOldestFirst,
  compareLedgersNewestFirst,
  projectLedgerEvents,
  readLedgerId,
  type PlanningLedgerView,
} from "./projection.js";
import {
  readLedgerStatus,
  readRequiredString,
} from "./context-readers.js";

const LEDGER_SCAN_LIMIT = 2000;

interface GetPlanningLedgerInput {
  readonly ledgerId: string;
  readonly project?: string;
}

interface ListPlanningLedgersInput {
  readonly ledgerStatus?: PlanningLedgerStatus;
  readonly linkedTaskId?: string;
  readonly limit?: number;
  readonly project?: string;
}

interface ListPlanningLedgersResult {
  readonly count: number;
  readonly ledgers: readonly PlanningLedgerView[];
  readonly project: string;
}


function readCloseItemStatuses(
  value: unknown,
): ReadonlyMap<string, PlanningLedgerItemStatus> {
  if (value === undefined) {
    return new Map();
  }
  if (!Array.isArray(value)) {
    throw new ConfigurationError('Field "context.items" must be an array.', 422, {
      field: "context.items",
    });
  }

  const statuses = new Map<string, PlanningLedgerItemStatus>();
  for (const [index, rawItem] of value.entries()) {
    if (!isJsonObject(rawItem)) {
      throw new ConfigurationError(`Field "context.items[${index}]" must be an object.`, 422, {
        field: `context.items[${index}]`,
      });
    }
    const item = rawItem as Record<string, unknown>;
    const itemId = readRequiredString(item.item_id, `context.items[${index}].item_id`);
    const status = readOptionalString(item.status);
    if (!status || !isPlanningLedgerItemStatus(status)) {
      throw new ConfigurationError(
        `Field "context.items[${index}].status" is not a supported planning ledger item status.`,
        422,
        { field: `context.items[${index}].status`, value: item.status },
      );
    }
    if (statuses.has(itemId)) {
      throw new ConfigurationError(`Planning ledger close repeats item "${itemId}".`, 422, {
        item_id: itemId,
      });
    }
    statuses.set(itemId, status);
  }
  return statuses;
}

function normalizeProject(project: string | undefined): string {
  const normalizedProject = readOptionalString(project);
  if (!normalizedProject) {
    throw new ConfigurationError('"project" is required.', 422, {
      parameter: "project",
    });
  }
  return normalizedProject;
}

export class PlanningLedgersService {
  constructor(private readonly eventStore: StorageAdapter) {}

  async getPlanningLedger(
    input: GetPlanningLedgerInput,
  ): Promise<PlanningLedgerView | null> {
    const project = normalizeProject(input.project);
    const ledgerId = readRequiredString(input.ledgerId, "ledger_id");
    const events = await this.loadLedgerEvents(project, ledgerId);
    if (events.length === 0) {
      return null;
    }

    return projectLedgerEvents(events);
  }

  /**
   * Keep ledger-level terminal state consistent with its item snapshots.
   * The close event may carry final item statuses itself, or callers may have
   * written those statuses in a preceding ledger_revise event.
   */
  async assertCloseEventAllowed(event: StoredEvent): Promise<void> {
    if (event.type !== "ledger_close") {
      return;
    }

    const context = event.context ?? {};
    const ledgerId = readRequiredString(context.ledger_id, "context.ledger_id");
    const ledgerStatus = readLedgerStatus(context.ledger_status);
    if (ledgerStatus !== "closed" && ledgerStatus !== "abandoned") {
      throw new ConfigurationError('Field "context.ledger_status" must be closed or abandoned.', 422, {
        field: "context.ledger_status",
        value: context.ledger_status,
      });
    }

    const ledger = await this.getPlanningLedger({
      ledgerId,
      project: normalizeProject(event.project),
    });
    if (!ledger) {
      throw new ConfigurationError(`Planning ledger "${ledgerId}" does not exist.`, 422, {
        ledger_id: ledgerId,
      });
    }
    if (ledger.status !== "open") {
      throw new ConfigurationError(`Planning ledger "${ledgerId}" is already terminal.`, 422, {
        ledger_id: ledgerId,
        ledger_status: ledger.status,
      });
    }

    const finalStatuses = new Map<string, PlanningLedgerItemStatus>(
      ledger.items.map((item) => [item.itemId, item.status] as const),
    );
    for (const [itemId, status] of readCloseItemStatuses(context.items)) {
      if (!finalStatuses.has(itemId)) {
        throw new ConfigurationError(
          `Planning ledger close references unknown item "${itemId}"; add it in a ledger revision first.`,
          422,
          { item_id: itemId, ledger_id: ledgerId },
        );
      }
      finalStatuses.set(itemId, status);
    }

    const unfinishedItemIds = [...finalStatuses]
      .filter(([, status]) => ledgerStatus === "closed"
        ? status !== "done"
        : status !== "done" && status !== "abandoned")
      .map(([itemId]) => itemId)
      .sort();
    if (unfinishedItemIds.length > 0) {
      const requiredStatuses = ledgerStatus === "closed" ? "done" : "done or abandoned";
      throw new ConfigurationError(
        `Cannot mark planning ledger "${ledgerId}" ${ledgerStatus} until every item is ${requiredStatuses}. ` +
          "Revise the listed items or include their final statuses in this close event.",
        422,
        {
          item_ids: unfinishedItemIds,
          ledger_id: ledgerId,
          ledger_status: ledgerStatus,
          remediation_kind: "revise_ledger_items_before_close",
        },
      );
    }
  }

  async listPlanningLedgers(
    input: ListPlanningLedgersInput,
  ): Promise<ListPlanningLedgersResult> {
    const project = normalizeProject(input.project);
    const limit = normalizeBoundedInteger(input.limit, {
      defaultValue: LIMIT_DEFAULT,
      maxValue: LIMIT_MAX,
      parameter: "limit",
    });
    const events = await this.loadLedgerEvents(project);
    const byLedgerId = new Map<string, StoredEvent[]>();

    for (const event of events) {
      const ledgerId = readLedgerId(event);
      if (!ledgerId) {
        continue;
      }

      const bucket = byLedgerId.get(ledgerId) ?? [];
      bucket.push(event);
      byLedgerId.set(ledgerId, bucket);
    }

    const ledgers = [...byLedgerId.values()]
      .map((ledgerEvents) => projectLedgerEvents(ledgerEvents))
      .filter((ledger) => !input.ledgerStatus || ledger.status === input.ledgerStatus)
      .filter((ledger) => !input.linkedTaskId || ledger.linkedTaskIds.includes(input.linkedTaskId))
      .sort(compareLedgersNewestFirst)
      .slice(0, limit);

    return {
      count: ledgers.length,
      ledgers,
      project,
    };
  }

  private async loadLedgerEvents(
    project: string,
    ledgerId?: string,
  ): Promise<readonly StoredEvent[]> {
    const batches = await Promise.all(
      PLANNING_LEDGER_EVENT_TYPES.map((type) =>
        this.eventStore.listRecent({
          limit: LEDGER_SCAN_LIMIT,
          projects: [project],
          type,
        }),
      ),
    );

    return batches
      .flat()
      .filter((event) => !ledgerId || readLedgerId(event) === ledgerId)
      .sort(compareEventsOldestFirst);
  }
}
