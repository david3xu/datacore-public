import * as vscode from "vscode";

import type {
  AttachmentView,
  ChatEntryKind,
  ChatViewState,
  LinkedTaskCardView,
} from "./chat-state";
import { escapeHtml } from "../shared/escape";

export const CHAT_VIEW_ID = "datacore.chatView";
export const CHAT_VIEW_FOCUS = `${CHAT_VIEW_ID}.focus`;

const FIND_PRIOR_SIMILAR_NOT_SUPPORTED =
  "Not supported. No published Runtime search contract is available to this client.";

function nonce(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let value = "";
  for (let index = 0; index < 32; index += 1) {
    value += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
  }
  return value;
}

function entryLabel(kind: ChatEntryKind): string {
  switch (kind) {
    case "user":
      return "You";
    case "client-status":
      return "Datacore · client";
    case "context-status":
      return "Datacore · context";
    case "runtime-status":
      return "Datacore · runtime";
    case "memory-status":
      return "Datacore · memory";
    case "task-status":
      return "Datacore · request";
    case "linked-task-status":
      return "Datacore · linked task";
  }
}

function limitText(maxLines: number, maxBytes: number): string {
  return `Attachment limit: ${maxLines} lines / ${maxBytes} bytes.`;
}

function sizeText(lineCount: number, byteCount: number): string {
  return `${lineCount} lines / ${byteCount} bytes`;
}

function renderAttachment(view: AttachmentView): string {
  switch (view.kind) {
    case "config-error":
      return `<div class="attach attach-error">Selected-text attachment is disabled: ${escapeHtml(view.detail)}</div>`;
    case "no-selection":
      return `<div class="attach">
        <button type="button" disabled>Attach selection</button>
        <span class="subtle">No selection to attach. ${escapeHtml(limitText(view.limits.maxLines, view.limits.maxBytes))}</span>
      </div>`;
    case "available":
      return `<div class="attach">
        <button type="button" id="attach-btn">Attach selection (${escapeHtml(sizeText(view.lineCount, view.byteCount))})</button>
        <span class="subtle">Selection ${escapeHtml(view.rangeLabel)} is available but not attached, so it will not be sent. ${escapeHtml(limitText(view.limits.maxLines, view.limits.maxBytes))}</span>
      </div>`;
    case "too-large":
      return `<div class="attach attach-error">
        <button type="button" disabled>Attach selection</button>
        <span>Selection ${escapeHtml(view.rangeLabel)} is too large to attach: ${escapeHtml(sizeText(view.lineCount, view.byteCount))} exceeds the limit of ${view.limits.maxLines} lines / ${view.limits.maxBytes} bytes. Select a smaller range. You can still ask without attaching it.</span>
      </div>`;
    case "attached":
      return `<div class="attach attach-ok">
        <span>Attached selection · ${escapeHtml(view.rangeLabel)} · ${escapeHtml(sizeText(view.lineCount, view.byteCount))}</span>
        <button type="button" id="remove-btn">Remove attached selection</button>
        <span class="subtle">${escapeHtml(limitText(view.limits.maxLines, view.limits.maxBytes))} This selected text will be included with your next prompt.</span>
      </div>`;
  }
}

function field(label: string, value: string): string {
  return `<div><span class="field-label">${escapeHtml(label)}:</span> ${escapeHtml(value)}</div>`;
}

function refreshLinkedButton(): string {
  return `<button type="button" id="refresh-linked-btn">Refresh</button>`;
}

function renderLinkedTask(view: LinkedTaskCardView): string {
  if (view.kind === "none") {
    return `<section class="linked">
      <div class="linked-head"><strong>Linked Runtime task (read-only)</strong></div>
      <p class="subtle">No linked Runtime task yet. Ask Datacore, and the task created from your prompt will appear here.</p>
    </section>`;
  }

  const head = `<div class="linked-head"><strong>Linked Runtime task (read-only)</strong>${refreshLinkedButton()}</div>`;

  if (view.kind === "loading") {
    return `<section class="linked">
      ${head}
      ${field("task_id", view.taskId)}
      ${field("event_id", view.eventId)}
      ${field("project", view.project)}
      <p class="subtle">Fetching current state from the Runtime…</p>
    </section>`;
  }

  if (view.kind === "unavailable") {
    return `<section class="linked">
      ${head}
      ${field("task_id", view.taskId)}
      ${field("event_id", view.eventId)}
      ${field("project", view.project)}
      <p class="attach-error">${escapeHtml(view.reason)}</p>
    </section>`;
  }

  const v = view.visibility;
  const phase = v.phase ?? "unknown";
  const assignee = v.assignee ?? "none";
  const lease = v.lease ? `${v.lease.holder} (expires ${v.lease.expiresAt})` : "none";
  const workers = `${v.workers.liveCount} live / ${v.workers.totalCount} eligible`;
  const lifecycle = `${v.lifecycle.ready ? "ready" : "not ready"} - ${v.lifecycle.summary}`;
  const latestReview = v.latestReview
    ? `${v.latestReview.verdict} by ${v.latestReview.source} (${v.latestReview.timestamp})`
    : "none yet";
  const latestAction = v.latestAction
    ? `${v.latestAction.action} by ${v.latestAction.source} (${v.latestAction.timestamp})`
    : "none yet";

  return `<section class="linked">
    ${head}
    <div class="linked-fields">
      ${field("task_id", v.taskId)}
      ${field("event_id", view.eventId)}
      ${field("project", v.project)}
      ${field("status", v.status)}
      ${field("phase", phase)}
      ${field("assignee", assignee)}
      ${field("lease", lease)}
      ${field("workers", workers)}
      ${field("lifecycle", lifecycle)}
      ${field("latest review", latestReview)}
      ${field("latest action", latestAction)}
      ${field("summary", v.summary)}
    </div>
    <p class="subtle">Last refreshed on demand. This card does not auto-update.</p>
  </section>`;
}

function renderEntries(state: ChatViewState): string {
  if (state.entries.length === 0) {
    return `<section class="empty">
      <strong>Ask Datacore for help with this workspace.</strong>
      <p>This client connects to the Datacore Runtime and can record an inspectable Runtime request for what you ask. Live assistant chat responses are not available in this version yet.</p>
    </section>`;
  }

  return state.entries
    .map((entry) => {
      return `<article class="entry ${entry.kind}">
        <div class="entry-label">${escapeHtml(entryLabel(entry.kind))}</div>
        <div class="entry-text">${escapeHtml(entry.text)}</div>
      </article>`;
    })
    .join("");
}

export function renderChatHtml(webview: vscode.Webview, state: ChatViewState): string {
  const scriptNonce = nonce();
  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${scriptNonce}'`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
  ].join("; ");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Datacore Chat</title>
  <style>
    body { color: var(--vscode-foreground); background: var(--vscode-editor-background); font-family: var(--vscode-font-family); margin: 0; }
    main { display: flex; flex-direction: column; gap: 16px; padding: 16px; }
    h1 { font-size: 18px; margin: 0; }
    .subtle { color: var(--vscode-descriptionForeground); }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .chip { border: 1px solid var(--vscode-panel-border); border-radius: 999px; padding: 4px 8px; }
    .status, .empty, .entry, .attach, .similar, .linked { border: 1px solid var(--vscode-panel-border); border-radius: 8px; padding: 12px; }
    .attach { display: flex; flex-direction: column; gap: 6px; }
    .attach-error { border-color: var(--vscode-inputValidation-errorBorder); }
    .attach-ok { border-left: 3px solid var(--vscode-charts-green); }
    .linked { border-left: 3px solid var(--vscode-charts-yellow); }
    .linked-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
    .linked-fields { display: flex; flex-direction: column; gap: 2px; }
    .field-label { color: var(--vscode-descriptionForeground); }
    .entry { border-left: 3px solid var(--vscode-panel-border); }
    .entry.user { border-left-color: var(--vscode-focusBorder); }
    .entry.context-status { border-left-color: var(--vscode-charts-purple); }
    .entry.runtime-status { border-left-color: var(--vscode-charts-blue); }
    .entry.memory-status { border-left-color: var(--vscode-charts-orange); }
    .entry.task-status { border-left-color: var(--vscode-charts-green); }
    .entry.linked-task-status { border-left-color: var(--vscode-charts-yellow); }
    .entry-label { color: var(--vscode-descriptionForeground); font-size: 12px; margin-bottom: 6px; text-transform: uppercase; }
    .entry-text { white-space: pre-wrap; }
    form { display: flex; flex-direction: column; gap: 8px; }
    textarea { background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border); color: var(--vscode-input-foreground); min-height: 92px; padding: 8px; resize: vertical; }
    button { background: var(--vscode-button-background); border: none; color: var(--vscode-button-foreground); cursor: pointer; padding: 6px 10px; }
    button:disabled { opacity: 0.6; cursor: not-allowed; }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>Datacore Chat</h1>
      <p class="subtle">Chat is the product. Start by asking Datacore for help.</p>
    </header>
    <section class="status">
      <div><strong>Runtime:</strong> ${escapeHtml(state.runtime.runtimeHeadline)}</div>
      <div><strong>Project:</strong> ${escapeHtml(state.runtime.projectLabel)}</div>
      <div><strong>Identity:</strong> ${escapeHtml(state.runtime.identityHeadline)}</div>
      <div><strong>Memory/Search:</strong> ${escapeHtml(state.runtime.memoryHeadline)}</div>
    </section>
    <section>
      <div class="chips">
        <span class="chip">${escapeHtml(state.context.workspaceLabel)}</span>
        <span class="chip">${escapeHtml(state.context.fileLabel)}</span>
        <span class="chip">${escapeHtml(state.context.selectionLabel)}</span>
      </div>
      ${renderAttachment(state.attachment)}
    </section>
    <section aria-label="Transcript">
      ${renderEntries(state)}
    </section>
    ${renderLinkedTask(state.linkedTask)}
    <form id="chat-form">
      <textarea id="prompt" aria-label="Ask Datacore" placeholder="Ask Datacore for help with this workspace"></textarea>
      <button type="submit">Ask Datacore</button>
    </form>
    <section class="similar">
      <button type="button" disabled>Find prior similar work</button>
      <p class="subtle">${escapeHtml(FIND_PRIOR_SIMILAR_NOT_SUPPORTED)}</p>
    </section>
  </main>
  <script nonce="${scriptNonce}">
    const vscode = acquireVsCodeApi();
    const form = document.getElementById("chat-form");
    const prompt = document.getElementById("prompt");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      vscode.postMessage({ type: "sendPrompt", prompt: prompt.value });
      prompt.value = "";
    });
    prompt.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        form.requestSubmit();
      }
    });
    const attachButton = document.getElementById("attach-btn");
    if (attachButton) {
      attachButton.addEventListener("click", () => {
        vscode.postMessage({ type: "attachSelection" });
      });
    }
    const removeButton = document.getElementById("remove-btn");
    if (removeButton) {
      removeButton.addEventListener("click", () => {
        vscode.postMessage({ type: "removeSelection" });
      });
    }
    const refreshLinkedButton = document.getElementById("refresh-linked-btn");
    if (refreshLinkedButton) {
      refreshLinkedButton.addEventListener("click", () => {
        vscode.postMessage({ type: "refreshLinkedTask" });
      });
    }
  </script>
</body>
</html>`;
}
