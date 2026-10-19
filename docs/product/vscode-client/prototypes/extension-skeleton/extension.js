const vscode = require("vscode");

const VIEW_ID = "datacore.skeleton.chat";
const PANEL_TYPE = "datacore.skeleton.chatPanel";
const CMD = {
  newChat: "datacore.skeleton.newChat",
  newAgent: "datacore.skeleton.newAgent",
  settings: "datacore.skeleton.settings",
  more: "datacore.skeleton.more",
};

// Single source of demo session data — used by both compact and expanded layouts.
const SESSIONS = [
  { id: "hi", name: "hi", sub: "+133 \u22120 \u00b7 40 mins ago" },
  { id: "init", name: "/init", sub: "1 day ago" },
];

function nonce() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 24; i++) out += chars.charAt(Math.floor(Math.random() * chars.length));
  return out;
}

function mediaUri(webview, context, file) {
  return webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, "media", file));
}

function sessionsList(activeFirst) {
  return SESSIONS.map(function (s, i) {
    var act = (activeFirst && i === 0) ? " active" : "";
    return '<div class="sess-item' + act + '" data-open="' + s.id + '">'
      + '<span class="sess-ico">\u25c7</span>'
      + '<div class="sess-main"><div class="sess-name">' + s.name + '</div>'
      + '<div class="sess-sub">' + s.sub + '</div></div></div>';
  }).join("");
}

function compactBody() {
  return `
  <div class="fill">
    <div class="sess-head">
      <span class="sess-title">Sessions</span>
      <div class="sess-tools">
        <button class="icon-btn sm" data-act="refresh" title="Refresh">\u21bb</button>
        <button class="icon-btn sm" data-act="search" title="Search">\u2315</button>
        <button class="icon-btn sm active" data-act="filter" title="Filter">\u25bd</button>
        <button class="icon-btn sm" id="expandToggle" title="Toggle size \u2014 expand">\u25a5</button>
      </div>
    </div>
    <div class="sess-list">${sessionsList(false)}</div>
    <div class="bottom">
      <div class="tip"><b>Tip:</b> Ask Datacore to draw an architectural diagram with <b>Mermaid</b> \u2014 e.g. \u201cdiagram the runtime event flow\u201d.</div>
      <div class="composer">
        <div class="inputwrap"><textarea id="sessInput" rows="1" placeholder="Run tasks in the background, or type # for adding context"></textarea></div>
        <div class="composer-bar">
          <button class="icon-btn sm" data-act="attach" title="Add context">+</button>
          <button class="icon-btn sm" data-act="tools" title="Tools">&lt;/&gt;</button>
          <span class="mode" data-act="mode">Agent</span>
          <span class="model" data-act="model">Auto \u25be</span>
          <button class="send" id="sessSend" title="Send">\u21b5</button>
        </div>
      </div>
      <div class="foot"><span>\u25c7 Datacore</span><span>Default Approvals</span><span>Workspace</span></div>
    </div>
  </div>`;
}

function expandedBody() {
  return `
  <div class="fill">
    <div class="ex-head">
      <span class="ex-title">Chat</span>
      <div class="sess-tools">
        <button class="icon-btn sm" data-act="search" title="Search">\u2315</button>
        <button class="icon-btn sm" id="collapseToggle" title="Toggle size \u2014 shrink">\u25a5</button>
      </div>
    </div>
    <div class="ex-split">
      <div class="ex-left">
        <div class="sess-head">
          <span class="sess-title">Sessions</span>
          <div class="sess-tools">
            <button class="icon-btn sm" data-act="refresh" title="Refresh">\u21bb</button>
            <button class="icon-btn sm" data-act="search" title="Search">\u2315</button>
            <button class="icon-btn sm active" data-act="filter" title="Filter">\u25bd</button>
          </div>
        </div>
        <div class="sess-list">${sessionsList(true)}</div>
      </div>
      <div class="ex-right">
        <div class="transcript">
          <div class="row user"><div class="bubble">hi</div></div>
          <div class="row asst">
            <div class="avatar">\u25c7</div>
            <div class="asst-main">
              <div class="asst-name">Datacore</div>
              <div class="asst-body">Hi \u2014 what do you need help with?</div>
              <div class="asst-foot"><span class="meta">Runtime \u00b7 ready</span><button class="icon-btn sm" id="copyBtn" title="Copy">\u29c9</button></div>
            </div>
          </div>
        </div>
        <div class="changes">
          <div class="changes-head"><span class="ch-toggle">1 file changed <span class="add">+133</span> <span class="del">\u22120</span></span><button class="apply" data-act="apply">Apply</button></div>
          <div class="changes-file"><span class="cf-name">elixir-functional-background.md<span class="cf-dir">prac04</span></span><span class="cf-stat"><span class="add">+133</span> <span class="del">\u22120</span></span></div>
        </div>
        <div class="composer composer-pad">
          <div class="inputwrap"><textarea id="convoInput" rows="1" placeholder="Run tasks in the background, or type # for adding context"></textarea></div>
          <div class="composer-bar">
            <button class="icon-btn sm" data-act="attach" title="Add context">+</button>
            <button class="icon-btn sm" data-act="tools" title="Tools">&lt;/&gt;</button>
            <span class="mode" data-act="mode">Agent</span>
            <span class="model" data-act="model">Auto \u25be</span>
            <button class="send" id="convoSend" title="Send">\u21b5</button>
          </div>
        </div>
        <div class="foot"><span>\u25c7 Datacore</span><span>Default Approvals</span><span>Workspace</span></div>
      </div>
    </div>
  </div>`;
}

function pageHtml(webview, context, bodyHtml, jsFile) {
  const n = nonce();
  const css = mediaUri(webview, context, "main.css");
  const js = mediaUri(webview, context, jsFile);
  const csp = `default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource}; script-src 'nonce-${n}';`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">`
    + `<meta http-equiv="Content-Security-Policy" content="${csp}">`
    + `<meta name="viewport" content="width=device-width, initial-scale=1.0">`
    + `<link rel="stylesheet" href="${css}"></head><body>`
    + bodyHtml
    + `<script nonce="${n}" src="${js}"></script></body></html>`;
}

function getCompactHtml(webview, context) {
  return pageHtml(webview, context, compactBody(), "compact.js");
}

function getExpandedHtml(webview, context) {
  return pageHtml(webview, context, expandedBody(), "expanded.js");
}

function activate(context) {
  let chatView;
  let panel;

  function openExpandedPanel() {
    if (panel) { panel.reveal(vscode.ViewColumn.Active); return; }
    panel = vscode.window.createWebviewPanel(
      PANEL_TYPE,
      "Datacore Chat",
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "media")],
      }
    );
    panel.webview.html = getExpandedHtml(panel.webview, context);
    panel.webview.onDidReceiveMessage(onExpandedMessage);
    panel.onDidDispose(function () { panel = undefined; });
  }

  function onCompactMessage(m) {
    if (m.type === "expand" || m.type === "open") { openExpandedPanel(); return; }
    if (m.type === "send") {
      vscode.window.showInformationMessage(m.text ? ('Datacore (demo): "' + m.text + '"') : "Datacore (demo): empty message.");
      return;
    }
    if (m.type === "ui") {
      vscode.window.showInformationMessage('Datacore (demo): "' + m.id + '" \u2014 placeholder in this skeleton.');
      return;
    }
  }

  function onExpandedMessage(m) {
    if (m.type === "collapse") { if (panel) { panel.dispose(); } return; }
    if (m.type === "send") {
      vscode.window.showInformationMessage(m.text ? ('Datacore (demo): "' + m.text + '"') : "Datacore (demo): empty message.");
      return;
    }
    if (m.type === "ui") {
      if (m.id === "apply") {
        vscode.window.showInformationMessage("Datacore (demo): would apply the 133 changes (governed).");
        return;
      }
      vscode.window.showInformationMessage('Datacore (demo): "' + m.id + '" \u2014 placeholder in this skeleton.');
      return;
    }
  }

  const provider = {
    resolveWebviewView: function (view) {
      chatView = view;
      view.webview.options = {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "media")],
      };
      view.webview.html = getCompactHtml(view.webview, context);
      view.webview.onDidReceiveMessage(onCompactMessage);
    },
  };

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VIEW_ID, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand(CMD.newChat, function () {
      if (chatView) chatView.webview.html = getCompactHtml(chatView.webview, context);
      if (panel) panel.webview.html = getExpandedHtml(panel.webview, context);
      vscode.window.showInformationMessage("Datacore (demo): started a new chat.");
    }),
    vscode.commands.registerCommand(CMD.newAgent, function () {
      vscode.window.showInformationMessage('Datacore (demo): "new agent" \u2014 placeholder in this skeleton.');
    }),
    vscode.commands.registerCommand(CMD.settings, function () {
      vscode.commands.executeCommand("workbench.action.openSettings", "datacore");
    }),
    vscode.commands.registerCommand(CMD.more, function () {
      vscode.window.showInformationMessage('Datacore (demo): "more actions" \u2014 placeholder in this skeleton.');
    })
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
