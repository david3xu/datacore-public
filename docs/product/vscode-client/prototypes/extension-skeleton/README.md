# Datacore Chat — runnable VS Code skeleton (Copilot-style: Sessions + Conversation)

A minimal, **F5-runnable** VS Code extension reproducing the Copilot chat experience:

- **Sessions start window** (default): a `Sessions` header with a toolbar (refresh, search,
  filter, panel-toggle), the session list (each row: title + `+N −N · time`), a Tip box, the
  composer, and the footer (Datacore · Default Approvals · Workspace).
- **Conversation view**: opened by clicking a session — back arrow + title + header tools, the
  transcript (user bubble + assistant reply), a changes strip with **Apply**, the composer
  (`+ </> Agent Auto ≣ ↵`), and the footer.

The **CHAT row** (VS Code view title) carries New (`+`), Settings (gear), More (`…`); VS Code
adds the maximize/close controls. The **SESSIONS row** toolbar is inside the webview.

Presentation-only: no Runtime wired in. Plain JavaScript, **zero dependencies, zero build step**.

## Run it

1. `code docs/product/vscode-client/prototypes/extension-skeleton`
2. Press **F5** → the **[Extension Development Host]** window opens.
3. Click the **Datacore** diamond in the activity bar → the **Sessions** start window appears.
4. Click a session (e.g. "hi") → the **conversation** opens. Back arrow returns to Sessions.

Everything is themed with live `--vscode-*` tokens and wraps cleanly at narrow widths.
