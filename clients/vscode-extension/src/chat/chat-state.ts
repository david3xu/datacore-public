import type { LinkedTaskVisibility } from "../runtime/linked-task";

export interface ChatContextState {
  readonly workspaceLabel: string;
  readonly fileLabel: string;
  readonly selectionLabel: string;
}

export interface ChatRuntimeState {
  readonly runtimeHeadline: string;
  readonly projectLabel: string;
  readonly identityHeadline: string;
  readonly memoryHeadline: string;
}

export interface AttachmentLimitsLabel {
  readonly maxLines: number;
  readonly maxBytes: number;
}

// What the attachment control should render. "available" means a selection is
// within bounds and can be attached; "too-large" means it is refused; "attached"
// means an explicit snapshot is held; "config-error" means the configured bound
// is invalid and attachment is disabled.
export type AttachmentView =
  | { readonly kind: "config-error"; readonly detail: string }
  | { readonly kind: "no-selection"; readonly limits: AttachmentLimitsLabel }
  | {
      readonly kind: "available";
      readonly rangeLabel: string;
      readonly lineCount: number;
      readonly byteCount: number;
      readonly limits: AttachmentLimitsLabel;
    }
  | {
      readonly kind: "too-large";
      readonly rangeLabel: string;
      readonly lineCount: number;
      readonly byteCount: number;
      readonly limits: AttachmentLimitsLabel;
    }
  | {
      readonly kind: "attached";
      readonly rangeLabel: string;
      readonly lineCount: number;
      readonly byteCount: number;
      readonly limits: AttachmentLimitsLabel;
    };

// Read-only visibility card for the single task created by a chat prompt. Only
// the current chat-linked task is shown; there is no global list or board.
export type LinkedTaskCardView =
  | { readonly kind: "none" }
  | {
      readonly kind: "loading";
      readonly taskId: string;
      readonly eventId: string;
      readonly project: string;
    }
  | {
      readonly kind: "ready";
      readonly taskId: string;
      readonly eventId: string;
      readonly visibility: LinkedTaskVisibility;
    }
  | {
      readonly kind: "unavailable";
      readonly taskId: string;
      readonly eventId: string;
      readonly project: string;
      readonly reason: string;
    };

// Transcript entries are visibly distinct so a context, runtime, memory,
// request, or linked-task status line is never presented as an assistant answer.
export type ChatEntryKind =
  | "user"
  | "client-status"
  | "context-status"
  | "runtime-status"
  | "memory-status"
  | "task-status"
  | "linked-task-status";

export interface ChatEntry {
  readonly id: string;
  readonly kind: ChatEntryKind;
  readonly text: string;
}

export interface ChatViewState {
  readonly context: ChatContextState;
  readonly runtime: ChatRuntimeState;
  readonly attachment: AttachmentView;
  readonly linkedTask: LinkedTaskCardView;
  readonly entries: readonly ChatEntry[];
}
