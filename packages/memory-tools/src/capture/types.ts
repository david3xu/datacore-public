import type { RuntimeArgs } from "../shared/runtime-args.ts";

export interface CaptureArgs extends RuntimeArgs {
  input?: string;
  dry_run?: boolean;
  strict?: boolean;
  type?: string;
  source?: string;
  project?: string;
  content?: string;
  memory_kind?: string;
  origin_client?: string;
  origin_session_id?: string;
  worker_session_event_id?: string;
  task_id?: string;
  phase?: string;
  compression_source?: string;
  redaction_state?: string;
  content_hash?: string;
}
