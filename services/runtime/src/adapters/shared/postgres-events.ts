import type { EventContext } from "../../platform/events/envelope.js";

export interface PostgresEventRow {
  readonly content: string;
  readonly context: EventContext | null;
  readonly event_id: string;
  readonly project: string;
  readonly source: string;
  readonly timestamp: Date | string;
  readonly type: string;
}
