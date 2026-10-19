import * as vscode from "vscode";

import type { ChatController } from "../chat/chat-controller";
import { openChat } from "./open-chat";

export async function askDatacore(chat: ChatController): Promise<void> {
  await openChat();
  const prompt = await vscode.window.showInputBox({
    title: "Ask Datacore",
    prompt: "Enter a prompt for Datacore Chat",
    ignoreFocusOut: true,
  });

  if (prompt === undefined) {
    return;
  }

  chat.submitPrompt(prompt);
}
