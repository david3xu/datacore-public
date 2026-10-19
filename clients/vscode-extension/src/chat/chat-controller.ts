import * as vscode from "vscode";

import { readChatContext, readSelectionSnapshot, type SelectionSnapshot } from "./chat-context";
import { CHAT_VIEW_ID, renderChatHtml } from "./chat-panel";
import { isChatWebviewMessage } from "./chat-messages";
import { isWithinLimits, readSelectionLimits } from "./selection-attachment";
import type {
  AttachmentView,
  ChatContextState,
  ChatEntry,
  ChatEntryKind,
  ChatViewState,
  LinkedTaskCardView,
} from "./chat-state";
import { readDatacoreConfig } from "../shared/config";
import type { RuntimeClientAdapter } from "../runtime/runtime-client-adapter";
import {
  buildRuntimeHeaderState,
  CHAT_RESPONSE_CONTRACT_AVAILABLE,
} from "../runtime/runtime-capabilities";
import type { ChatRequestAttachment } from "../runtime/chat-request";
import { deriveMemoryStatus, type MemoryStatus } from "../runtime/memory-status";
import type { LinkedTaskOutcome, LinkedTaskRef } from "../runtime/linked-task";
import type {
  RuntimeAuthResult,
  RuntimeConnection,
  TaskFallbackOutcome,
} from "../runtime/runtime-connection";

const PROMPT_REQUIRED_WARNING = "Datacore: enter a prompt first.";
const NO_SELECTION_WARNING = "Datacore: there is no selection to attach.";
const SELECTION_TOO_LARGE_WARNING = "Datacore: the selection is too large to attach.";
const ATTACHMENT_CONFIG_WARNING =
  "Datacore: selected-text attachment is disabled by an invalid configuration.";
const NO_LINKED_TASK_INFO = "Datacore: no linked task to refresh yet.";
const NO_CHAT_CONTRACT_MESSAGE =
  "The Runtime is reachable, but this version does not publish a chat response contract, so there is no assistant answer yet.";
const NEEDS_TOKEN_FOR_TASK_MESSAGE =
  "Recording a Runtime request needs a token. Set datacore.runtimeToken to enable it.";
const UNAUTHORIZED_FOR_TASK_MESSAGE =
  "The Runtime rejected the configured token. Update datacore.runtimeToken before recording Runtime requests.";
const MISSING_PROJECT_MESSAGE = "Set datacore.project before recording a Runtime request.";
const LINKED_TASK_FETCHING = "Fetching linked task state...";

function describeAuth(auth: RuntimeAuthResult): string {
  switch (auth.kind) {
    case "no-token":
      return "No token is configured, so the caller identity is unverified.";
    case "resolved":
      return `Authenticated as ${auth.agentId}.`;
    case "unauthorized":
      return "The configured token was rejected by the Runtime.";
    case "error":
      return `Identity check failed: ${auth.detail}`;
  }
}

function describeConnection(connection: RuntimeConnection): string {
  switch (connection.kind) {
    case "not-configured":
      return "Runtime is not configured. Set datacore.runtimeUrl to connect this chat to the Runtime.";
    case "invalid-url":
      return `Runtime URL is not valid: ${connection.detail}`;
    case "unreachable":
      return `Could not reach the Runtime at ${connection.url} because ${connection.detail}. Check that Datacore is running.`;
    case "reachable": {
      const readiness =
        connection.readiness === "ready"
          ? `Runtime is ready at ${connection.url}.`
          : `Runtime is reachable at ${connection.url} but reports a degraded readiness state.`;
      return `${readiness} ${describeAuth(connection.auth)}`;
    }
  }
}

function describeTaskOutcome(outcome: TaskFallbackOutcome): string {
  switch (outcome.kind) {
    case "created":
      return `Recorded a Runtime request. Track it in the Runtime as task_id=${outcome.taskId} (event_id=${outcome.eventId}).`;
    case "missing-project":
      return MISSING_PROJECT_MESSAGE;
    case "no-token":
      return NEEDS_TOKEN_FOR_TASK_MESSAGE;
    case "unauthorized":
      return UNAUTHORIZED_FOR_TASK_MESSAGE;
    case "unreachable":
      return `Could not reach the Runtime to record a request because ${outcome.detail}.`;
    case "failed":
      return `Could not record a Runtime request: ${outcome.detail}`;
  }
}

export class ChatController implements vscode.WebviewViewProvider, vscode.Disposable {
  private readonly entries: ChatEntry[] = [];
  private view: vscode.WebviewView | undefined;
  private connection: RuntimeConnection | undefined;
  private attachedSelection: SelectionSnapshot | undefined;
  private linkedTaskRef: LinkedTaskRef | undefined;
  private linkedTaskCard: LinkedTaskCardView = { kind: "none" };
  private nextEntryId = 1;

  constructor(private readonly runtime: RuntimeClientAdapter) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
    };
    view.webview.onDidReceiveMessage((message: unknown) => {
      if (!isChatWebviewMessage(message)) {
        return;
      }
      switch (message.type) {
        case "sendPrompt":
          this.submitPrompt(message.prompt);
          break;
        case "attachSelection":
          this.attachSelection();
          break;
        case "removeSelection":
          this.removeSelection();
          break;
        case "refreshLinkedTask":
          this.refreshLinkedTask();
          break;
      }
    });
    this.render();
    this.refreshRuntime();
  }

  submitPrompt(prompt: string): void {
    void this.runSubmit(prompt);
  }

  attachSelection(): void {
    const limitsResult = readSelectionLimits();
    if (limitsResult.kind === "invalid-config") {
      void vscode.window.showWarningMessage(ATTACHMENT_CONFIG_WARNING);
      this.render();
      return;
    }
    const snapshot = readSelectionSnapshot();
    if (snapshot === undefined) {
      void vscode.window.showWarningMessage(NO_SELECTION_WARNING);
      this.render();
      return;
    }
    if (!isWithinLimits(snapshot, limitsResult.limits)) {
      void vscode.window.showWarningMessage(SELECTION_TOO_LARGE_WARNING);
      this.render();
      return;
    }
    this.attachedSelection = snapshot;
    this.render();
  }

  removeSelection(): void {
    this.attachedSelection = undefined;
    this.render();
  }

  // Explicit user refresh of the linked task. No-op with a notice when no chat
  // prompt has created a task yet.
  refreshLinkedTask(): void {
    const ref = this.linkedTaskRef;
    if (ref === undefined) {
      void vscode.window.showInformationMessage(NO_LINKED_TASK_INFO);
      return;
    }
    void this.runLinkedTaskFetch(ref, true);
  }

  // Re-render with the latest editor context. Does not contact the Runtime, so
  // editor and selection changes never trigger network activity, and never
  // replace an attached snapshot or refetch linked task state.
  refresh(): void {
    this.render();
  }

  // Re-probe the Runtime, then re-render. Used when the view first opens and
  // when configuration changes. If a linked task exists, its state is refreshed
  // silently as part of the same event-driven refresh (no transcript noise).
  refreshRuntime(): void {
    void this.runRefreshRuntime();
  }

  dispose(): void {
    this.view = undefined;
  }

  private async runSubmit(prompt: string): Promise<void> {
    const trimmed = prompt.trim();
    if (trimmed.length === 0) {
      void vscode.window.showWarningMessage(PROMPT_REQUIRED_WARNING);
      return;
    }
    const context = readChatContext();
    const send = this.computeContextForSend(context);

    this.append("user", trimmed);
    this.append("context-status", send.contextStatus);
    this.render();

    const connection = await this.runtime.probeConnection();
    this.connection = connection;
    this.append("runtime-status", describeConnection(connection));

    const memory = deriveMemoryStatus(connection);
    this.append("memory-status", memory.transcript);

    if (connection.kind !== "reachable") {
      this.render();
      return;
    }

    if (CHAT_RESPONSE_CONTRACT_AVAILABLE) {
      // Reserved for a future published chat-response contract; until it ships
      // the client does not fabricate an answer.
      this.render();
      return;
    }

    this.append("runtime-status", NO_CHAT_CONTRACT_MESSAGE);
    await this.tryTaskFallback(connection.auth, trimmed, context, send.attachment, memory);
    this.render();
  }

  private async tryTaskFallback(
    auth: RuntimeAuthResult,
    prompt: string,
    context: ChatContextState,
    attachment: ChatRequestAttachment,
    memory: MemoryStatus,
  ): Promise<void> {
    if (auth.kind === "no-token") {
      this.append("task-status", NEEDS_TOKEN_FOR_TASK_MESSAGE);
      return;
    }
    if (auth.kind === "unauthorized") {
      this.append("task-status", UNAUTHORIZED_FOR_TASK_MESSAGE);
      return;
    }
    if (auth.kind === "error") {
      this.append(
        "task-status",
        `Cannot record a Runtime request because the identity check failed: ${auth.detail}`,
      );
      return;
    }
    const outcome = await this.runtime.createChatRequestTask({
      source: auth.agentId,
      prompt,
      context,
      attachment,
      memory: { status: memory.value, used: memory.used },
    });
    this.append("task-status", describeTaskOutcome(outcome));

    if (outcome.kind === "created") {
      // Track only the current chat-created task and fetch its state once.
      const ref: LinkedTaskRef = {
        taskId: outcome.taskId,
        eventId: outcome.eventId,
        project: readDatacoreConfig().project,
      };
      this.linkedTaskRef = ref;
      this.append("linked-task-status", LINKED_TASK_FETCHING);
      await this.runLinkedTaskFetch(ref, true);
    }
  }

  // Fetches read-only visibility for the linked task and updates the card. When
  // announce is true, a concise status line is appended to the transcript.
  private async runLinkedTaskFetch(ref: LinkedTaskRef, announce: boolean): Promise<void> {
    this.linkedTaskCard = {
      kind: "loading",
      taskId: ref.taskId,
      eventId: ref.eventId,
      project: ref.project,
    };
    this.render();
    const outcome = await this.runtime.getLinkedTaskVisibility({
      taskId: ref.taskId,
      project: ref.project,
    });
    const status = this.resolveLinkedTaskOutcome(ref, outcome);
    if (announce) {
      this.append("linked-task-status", status);
    }
    this.render();
  }

  // Maps a linked-task outcome to the card view and returns a status line.
  private resolveLinkedTaskOutcome(ref: LinkedTaskRef, outcome: LinkedTaskOutcome): string {
    switch (outcome.kind) {
      case "ok": {
        this.linkedTaskCard = {
          kind: "ready",
          taskId: ref.taskId,
          eventId: ref.eventId,
          visibility: outcome.visibility,
        };
        const phase = outcome.visibility.phase ?? "unknown";
        return `Linked task ${ref.taskId} is ${outcome.visibility.status} (phase ${phase}).`;
      }
      case "missing-project":
        return this.markLinkedTaskUnavailable(
          ref,
          "Linked task state is unavailable: set datacore.project, then refresh.",
        );
      case "no-token":
        return this.markLinkedTaskUnavailable(
          ref,
          "Linked task state is unavailable: set datacore.runtimeToken, then refresh.",
        );
      case "unauthorized":
        return this.markLinkedTaskUnavailable(
          ref,
          "Linked task state is unavailable: the Runtime rejected the configured token. Update datacore.runtimeToken, then refresh.",
        );
      case "unreachable":
        return this.markLinkedTaskUnavailable(
          ref,
          `Linked task state is unavailable because ${outcome.detail}. The task id above is still valid; reconnect and refresh.`,
        );
      case "no-data":
        return this.markLinkedTaskUnavailable(
          ref,
          "The Runtime has no team state for this task yet. Refresh after it begins processing.",
        );
      case "failed":
        return this.markLinkedTaskUnavailable(ref, `Could not load linked task state: ${outcome.detail}`);
    }
  }

  private markLinkedTaskUnavailable(ref: LinkedTaskRef, reason: string): string {
    this.linkedTaskCard = {
      kind: "unavailable",
      taskId: ref.taskId,
      eventId: ref.eventId,
      project: ref.project,
      reason,
    };
    return reason;
  }

  // Decides what selected-text attachment travels with the request and the
  // honest context-status line. An attached snapshot is re-validated here so an
  // invalid configuration or a now-oversize snapshot is dropped rather than
  // sent.
  private computeContextForSend(context: ChatContextState): {
    attachment: ChatRequestAttachment;
    contextStatus: string;
  } {
    const base = `Context included: workspace (${context.workspaceLabel}), active file (${context.fileLabel}), selection (${context.selectionLabel}).`;
    const limitsResult = readSelectionLimits();
    const attached = this.attachedSelection;

    if (attached !== undefined) {
      if (limitsResult.kind === "ok" && isWithinLimits(attached, limitsResult.limits)) {
        return {
          attachment: {
            attached: true,
            text: attached.text,
            rangeLabel: attached.rangeLabel,
            lineCount: attached.lineCount,
            byteCount: attached.byteCount,
            limitLinesLabel: String(limitsResult.limits.maxLines),
            limitBytesLabel: String(limitsResult.limits.maxBytes),
          },
          contextStatus: `${base} Selected text attached (${attached.rangeLabel}, ${attached.lineCount} lines / ${attached.byteCount} bytes).`,
        };
      }
      const reason =
        limitsResult.kind === "invalid-config"
          ? `selected-text attachment is disabled (${limitsResult.detail})`
          : "the attached selection now exceeds the configured limit";
      return {
        attachment: { attached: false },
        contextStatus: `${base} An attached selection was not sent because ${reason}.`,
      };
    }

    const available = readSelectionSnapshot();
    if (available !== undefined) {
      return {
        attachment: { attached: false },
        contextStatus: `${base} A selection is available (${available.rangeLabel}, ${available.lineCount} lines / ${available.byteCount} bytes) but was not attached, so it was not sent.`,
      };
    }
    return {
      attachment: { attached: false },
      contextStatus: `${base} No selection was attached.`,
    };
  }

  private buildAttachmentView(): AttachmentView {
    const limitsResult = readSelectionLimits();
    if (limitsResult.kind === "invalid-config") {
      return { kind: "config-error", detail: limitsResult.detail };
    }
    const limits = { maxLines: limitsResult.limits.maxLines, maxBytes: limitsResult.limits.maxBytes };
    const attached = this.attachedSelection;
    if (attached !== undefined) {
      return {
        kind: "attached",
        rangeLabel: attached.rangeLabel,
        lineCount: attached.lineCount,
        byteCount: attached.byteCount,
        limits,
      };
    }
    const current = readSelectionSnapshot();
    if (current === undefined) {
      return { kind: "no-selection", limits };
    }
    if (!isWithinLimits(current, limitsResult.limits)) {
      return {
        kind: "too-large",
        rangeLabel: current.rangeLabel,
        lineCount: current.lineCount,
        byteCount: current.byteCount,
        limits,
      };
    }
    return {
      kind: "available",
      rangeLabel: current.rangeLabel,
      lineCount: current.lineCount,
      byteCount: current.byteCount,
      limits,
    };
  }

  private async runRefreshRuntime(): Promise<void> {
    this.connection = await this.runtime.probeConnection();
    this.render();
    const ref = this.linkedTaskRef;
    if (ref !== undefined) {
      await this.runLinkedTaskFetch(ref, false);
    }
  }

  private append(kind: ChatEntryKind, text: string): void {
    this.entries.push({ id: this.allocateEntryId(), kind, text });
  }

  private allocateEntryId(): string {
    const id = `entry-${this.nextEntryId}`;
    this.nextEntryId += 1;
    return id;
  }

  private snapshot(): ChatViewState {
    return {
      context: readChatContext(),
      runtime: buildRuntimeHeaderState(readDatacoreConfig(), this.connection),
      attachment: this.buildAttachmentView(),
      linkedTask: this.linkedTaskCard,
      entries: this.entries,
    };
  }

  private render(): void {
    if (!this.view) {
      return;
    }
    this.view.webview.html = renderChatHtml(this.view.webview, this.snapshot());
  }
}

export { CHAT_VIEW_ID };
