import * as vscode from "vscode";

import type { ChatContextState } from "./chat-state";
import { utf8ByteLength } from "./selection-attachment";

function activeWorkspaceLabel(editor: vscode.TextEditor | undefined): string {
  const folder = editor ? vscode.workspace.getWorkspaceFolder(editor.document.uri) : undefined;
  if (folder) {
    return folder.name;
  }
  const firstFolder = vscode.workspace.workspaceFolders?.[0];
  return firstFolder ? firstFolder.name : "No workspace";
}

function activeFileLabel(editor: vscode.TextEditor | undefined): string {
  if (!editor) {
    return "No active file";
  }
  return vscode.workspace.asRelativePath(editor.document.uri, false);
}

function rangeLabel(editor: vscode.TextEditor): string {
  const start = editor.selection.start.line + 1;
  const end = editor.selection.end.line + 1;
  return start === end ? `Line ${start}` : `Lines ${start}-${end}`;
}

function selectionLabel(editor: vscode.TextEditor | undefined): string {
  if (!editor || editor.selection.isEmpty) {
    return "No selection";
  }
  return rangeLabel(editor);
}

export function readChatContext(): ChatContextState {
  const editor = vscode.window.activeTextEditor;
  return {
    workspaceLabel: activeWorkspaceLabel(editor),
    fileLabel: activeFileLabel(editor),
    selectionLabel: selectionLabel(editor),
  };
}

// An explicit snapshot of the current editor selection, captured only when the
// user attaches it. Line count comes from the VS Code selection range; byte
// count is the UTF-8 size of the selected text. The text is held here so it can
// be attached as bounded content; it is sent only when the user attaches it.
export interface SelectionSnapshot {
  readonly text: string;
  readonly rangeLabel: string;
  readonly lineCount: number;
  readonly byteCount: number;
}

export function readSelectionSnapshot(): SelectionSnapshot | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.selection.isEmpty) {
    return undefined;
  }
  const text = editor.document.getText(editor.selection);
  const lineCount = editor.selection.end.line - editor.selection.start.line + 1;
  return {
    text,
    rangeLabel: rangeLabel(editor),
    lineCount,
    byteCount: utf8ByteLength(text),
  };
}
