import { randomUUID } from "node:crypto";

import type { ChatContextState } from "../chat/chat-state";

// Canonical shape of the task the chat client records when there is no chat
// response contract yet. One place defines the task_type, the id prefix, and
// the origin markers so nothing about this fallback is spelled twice.
export const CHAT_REQUEST_TASK_TYPE = "chat_request";
const CHAT_REQUEST_TASK_ID_PREFIX = "dc-vscode-";
const CHAT_REQUEST_ORIGIN = "vscode-chat";
const CHAT_REQUEST_CLIENT = "datacore-vscode-client";
const TASK_SUMMARY_MAX_LENGTH = 120;

// Attachment details carried as strings under context.metadata. When nothing
// is attached, only the base labels plus selection_attached="false" travel.
// When the user has explicitly attached a bounded selection, the selected text
// and its measured bounds travel too.
export type ChatRequestAttachment =
  | { readonly attached: false }
  | {
      readonly attached: true;
      readonly text: string;
      readonly rangeLabel: string;
      readonly lineCount: number;
      readonly byteCount: number;
      readonly limitLinesLabel: string;
      readonly limitBytesLabel: string;
    };

export interface ChatRequestMemory {
  readonly status: string;
  readonly used: boolean;
}

export interface ChatRequestTaskBody {
  readonly project: string;
  readonly source: string;
  readonly summary: string;
  readonly task_id: string;
  readonly task_type: string;
  readonly context: { readonly metadata: Record<string, string> };
}

// Collision-safe client-generated id. The prefix marks the origin client; the
// UUID guarantees uniqueness without depending on a Runtime round-trip.
export function generateChatRequestTaskId(): string {
  return `${CHAT_REQUEST_TASK_ID_PREFIX}${randomUUID()}`;
}

export function deriveTaskSummary(prompt: string): string {
  const collapsed = prompt.trim().replace(/\s+/g, " ");
  if (collapsed.length <= TASK_SUMMARY_MAX_LENGTH) {
    return collapsed;
  }
  return `${collapsed.slice(0, TASK_SUMMARY_MAX_LENGTH - 1).trimEnd()}…`;
}

// Builds the POST /api/v1/tasks body. Caller-owned workflow data is nested under
// context.metadata to satisfy the Runtime event context schema. Selected text
// and its bounds are included only when the user explicitly attached a
// selection; otherwise only labels travel and selection_attached is "false".
export function buildChatRequestTaskBody(input: {
  readonly project: string;
  readonly source: string;
  readonly prompt: string;
  readonly context: ChatContextState;
  readonly attachment: ChatRequestAttachment;
  readonly memory: ChatRequestMemory;
}): ChatRequestTaskBody {
  const metadata: Record<string, string> = {
    origin: CHAT_REQUEST_ORIGIN,
    client: CHAT_REQUEST_CLIENT,
    workspace: input.context.workspaceLabel,
    active_file: input.context.fileLabel,
    selection: input.context.selectionLabel,
    selection_attached: input.attachment.attached ? "true" : "false",
    memory_status: input.memory.status,
    memory_used: input.memory.used ? "true" : "false",
  };
  if (input.attachment.attached) {
    metadata.selection_text = input.attachment.text;
    metadata.selection_range = input.attachment.rangeLabel;
    metadata.selection_line_count = String(input.attachment.lineCount);
    metadata.selection_byte_count = String(input.attachment.byteCount);
    metadata.selection_limit_lines = input.attachment.limitLinesLabel;
    metadata.selection_limit_bytes = input.attachment.limitBytesLabel;
  }
  return {
    project: input.project,
    source: input.source,
    summary: deriveTaskSummary(input.prompt),
    task_id: generateChatRequestTaskId(),
    task_type: CHAT_REQUEST_TASK_TYPE,
    context: { metadata },
  };
}
