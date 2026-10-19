import * as vscode from "vscode";

import { askDatacore } from "./commands/ask-datacore";
import { openChat } from "./commands/open-chat";
import { ChatController, CHAT_VIEW_ID } from "./chat/chat-controller";
import { RuntimeClientAdapter } from "./runtime/runtime-client-adapter";
import { CONFIG_SECTION } from "./shared/config";

export function activate(context: vscode.ExtensionContext): void {
  const runtime = new RuntimeClientAdapter();
  const chat = new ChatController(runtime);

  context.subscriptions.push(chat);
  context.subscriptions.push(vscode.window.registerWebviewViewProvider(CHAT_VIEW_ID, chat));
  context.subscriptions.push(
    vscode.commands.registerCommand("datacore.openChat", () => openChat()),
    vscode.commands.registerCommand("datacore.askDatacore", () => askDatacore(chat)),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(CONFIG_SECTION)) {
        chat.refreshRuntime();
      }
    }),
    vscode.window.onDidChangeActiveTextEditor(() => {
      chat.refresh();
    }),
    vscode.window.onDidChangeTextEditorSelection(() => {
      chat.refresh();
    }),
  );
}

export function deactivate(): void {
  // VS Code disposes registered subscriptions on shutdown.
}
