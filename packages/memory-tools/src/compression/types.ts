import type { RuntimeArgs } from "../shared/runtime-args.ts";

export interface CompressArgs extends RuntimeArgs {
  limit: number;
  project?: string;
  source?: string;
  type?: string;
  event_id?: string[];
  origin_session_id?: string;
  origin_client?: string;
  task_id?: string;
  phase?: string;
  content_hash?: string;
  output_source: string;
  summary?: string;
  redaction_state: string;
  dry_run?: boolean;
  strict?: boolean;
}

export type CompressFilters = Pick<
  CompressArgs,
  "event_id" | "origin_session_id" | "task_id" | "phase" | "content_hash"
>;
