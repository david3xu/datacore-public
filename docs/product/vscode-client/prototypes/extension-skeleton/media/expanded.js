(function () {
  const vscode = acquireVsCodeApi();
  function post(type, extra) { vscode.postMessage(Object.assign({ type: type }, extra || {})); }
  function byId(id) { return document.getElementById(id); }

  const collapseBtn = byId("collapseToggle");
  if (collapseBtn) collapseBtn.addEventListener("click", function () { post("collapse"); });

  const send = byId("convoSend");
  if (send) send.addEventListener("click", function () {
    const ta = byId("convoInput");
    const v = ta ? ta.value.trim() : "";
    post("send", { text: v });
    if (ta) ta.value = "";
  });

  const copy = byId("copyBtn");
  if (copy) copy.addEventListener("click", function () {
    const t = document.querySelector(".asst-body");
    if (t && navigator.clipboard) { navigator.clipboard.writeText(t.textContent || ""); }
  });

  // left-column session selection is client-side (visual), plus a demo ping
  const items = document.querySelectorAll(".sess-item");
  items.forEach(function (el) {
    el.addEventListener("click", function () {
      items.forEach(function (x) { x.classList.remove("active"); });
      el.classList.add("active");
      post("ui", { id: "select-session", session: el.getAttribute("data-open") });
    });
  });

  document.querySelectorAll("[data-act]").forEach(function (el) {
    el.addEventListener("click", function () { post("ui", { id: el.getAttribute("data-act") }); });
  });
})();
