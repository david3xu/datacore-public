(function () {
  const vscode = acquireVsCodeApi();
  function post(type, extra) { vscode.postMessage(Object.assign({ type: type }, extra || {})); }
  function byId(id) { return document.getElementById(id); }

  const expandBtn = byId("expandToggle");
  if (expandBtn) expandBtn.addEventListener("click", function () { post("expand"); });

  const send = byId("sessSend");
  if (send) send.addEventListener("click", function () {
    const ta = byId("sessInput");
    const v = ta ? ta.value.trim() : "";
    post("send", { text: v });
    if (ta) ta.value = "";
  });

  // clicking a session opens it — which expands into the wide split view
  document.querySelectorAll(".sess-item").forEach(function (el) {
    el.addEventListener("click", function () { post("open", { id: el.getAttribute("data-open") }); });
  });

  // toolbar + composer buttons (refresh/search/filter/attach/tools/mode/model)
  document.querySelectorAll("[data-act]").forEach(function (el) {
    el.addEventListener("click", function () { post("ui", { id: el.getAttribute("data-act") }); });
  });
})();
