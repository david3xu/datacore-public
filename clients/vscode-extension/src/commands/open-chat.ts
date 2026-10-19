import * as vscode from "vscode";

import { CHAT_VIEW_FOCUS } from "../chat/chat-panel";

export async function openChat(): Promise<void> {
  await vscode.commands.executeCommand(CHAT_VIEW_FOCUS);
}
