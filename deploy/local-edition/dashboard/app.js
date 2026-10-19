// Datacore Observability Dashboard — vanilla JS, no build step.
//
// Renders the StatusReport returned by /api/status every poll interval.
// Same DOM classes as the prototype's React build, so the existing styles.css
// applies verbatim. No localStorage/sessionStorage; in-memory only.
//
// Read-only: no buttons emit events. The CLI invocation that produced the
// view is surfaced verbatim in the refresh bar; CLI hints next to actionable
// rows have a copy affordance but never call write paths.
"use strict";

// ─── Constants (no inline magic strings) ─────────────────────────────────
const API_STATUS_PATH = "/api/status";
const API_GRAPH_PATH = "/api/graph";
const API_GRAPH_STREAM_PATH = "/api/graph/stream";

const POLL_PRESETS_SECONDS = [1, 5, 15, 60, 300, 3600];
const GRAPH_HISTORY_PRESETS = [10, 25, 50, 100, 150];
const GRAPH_NEIGHBORHOOD_PRESETS = [6, 12, 24];
const GRAPH_REPLAY_SPEED_PRESETS = [0.5, 1, 2, 4];
const GRAPH_TIME_WINDOW_PRESETS = Object.freeze([
  { label: "15m", seconds: 15 * 60 },
  { label: "1h", seconds: 60 * 60 },
  { label: "6h", seconds: 6 * 60 * 60 },
  { label: "all", seconds: null },
]);
const GRAPH_TYPE_FILTERS = ["all", "project_register", "doc_node", "doc_edge", "code_node", "code_edge", "bridge_edge"];
const DEFAULT_GRAPH_SOURCE_FILTERS = ["all", "human:claude-desktop", "extractor:markdown-docs", "extractor:typescript-imports"];
const DEFAULT_POLL_INTERVAL_SECONDS = 5;
const DEFAULT_GRAPH_HISTORY_LIMIT = 25;
const DEFAULT_GRAPH_NEIGHBORHOOD_LIMIT = 12;
const MIN_POLL_INTERVAL_SECONDS = 1;
const MAX_POLL_INTERVAL_SECONDS = 3600;

const FLASH_DURATION_MS = 1500;
const COPY_FEEDBACK_MS = 1200;
const VISIBLE_REASONS_DEFAULT = 4;
const RELATIVE_AGE_TICK_MS = 1000;

const LIVENESS_STATE_HEARTBEAT_LIVE = "heartbeat_live";
const LIVENESS_STATE_HEARTBEAT_STALE = "heartbeat_stale";
const LIVENESS_STATE_LAUNCHER_HINT = "launcher_hint";
const LIVENESS_STATE_NOT_LIVE = "not_live";

const STATE_CLASS_BY_LIVENESS = Object.freeze({
  [LIVENESS_STATE_HEARTBEAT_LIVE]: "live",
  [LIVENESS_STATE_HEARTBEAT_STALE]: "stale",
  [LIVENESS_STATE_LAUNCHER_HINT]: "hint",
  [LIVENESS_STATE_NOT_LIVE]: "notlive",
});

const BLOCKER_CATEGORY_ACTIVE_REWORK = "active_rework";
const BLOCKER_CATEGORY_MISSING_DECISION_READINESS = "missing_decision_readiness";
const BLOCKER_CATEGORY_MISSING_LESSON_CAPTURE = "missing_lesson_capture";
const BLOCKER_CATEGORY_MISSING_REQUIRED_EVIDENCE = "missing_required_evidence";
const BLOCKER_CATEGORY_MISSING_REVIEW_VERDICT = "missing_review_verdict";
const BLOCKER_CATEGORY_NO_ELIGIBLE_WORKER = "no_eligible_worker";
const BLOCKER_CATEGORY_TASK_BLOCKED = "task_blocked";

const BLOCKER_GLYPH_BY_CATEGORY = Object.freeze({
  [BLOCKER_CATEGORY_ACTIVE_REWORK]: "↻",
  [BLOCKER_CATEGORY_MISSING_DECISION_READINESS]: "?",
  [BLOCKER_CATEGORY_MISSING_LESSON_CAPTURE]: "✎",
  [BLOCKER_CATEGORY_MISSING_REQUIRED_EVIDENCE]: "▢",
  [BLOCKER_CATEGORY_MISSING_REVIEW_VERDICT]: "✓",
  [BLOCKER_CATEGORY_NO_ELIGIBLE_WORKER]: "⊘",
  [BLOCKER_CATEGORY_TASK_BLOCKED]: "■",
});

const RUNTIME_STATUS_RUNNING = "running";

// Dispatch-preflight three-state per ADR 0021. Mirrors the CLI's
// PREFLIGHT_STATUS_* constants from datacore-status.ts so the dashboard
// renders the same vocabulary the CLI emits in its JSON output.
const PREFLIGHT_STATUS_OK = "ok";
const PREFLIGHT_STATUS_BLOCKED = "blocked";
const PREFLIGHT_STATUS_UNKNOWN = "unknown";

const IMPLEMENTATION_PIPELINE_STAGE_CREATED = "created";
const IMPLEMENTATION_PIPELINE_STAGE_DISPATCHED = "dispatched";
const IMPLEMENTATION_PIPELINE_STAGE_RUNNING = "running";
const IMPLEMENTATION_PIPELINE_STAGE_FAILED_DISPATCH = "failed_dispatch";
const IMPLEMENTATION_PIPELINE_STAGE_COMPLETED_WITH_EVIDENCE = "completed_with_evidence";
const IMPLEMENTATION_PIPELINE_STAGE_REVIEW_PENDING = "review_pending";
const IMPLEMENTATION_PIPELINE_STAGE_APPROVED = "approved";
const IMPLEMENTATION_PIPELINE_STAGE_REWORK = "rework";

const IMPLEMENTATION_PIPELINE_STAGE_LABELS = Object.freeze({
  [IMPLEMENTATION_PIPELINE_STAGE_CREATED]: "Created",
  [IMPLEMENTATION_PIPELINE_STAGE_DISPATCHED]: "Dispatched",
  [IMPLEMENTATION_PIPELINE_STAGE_RUNNING]: "Running",
  [IMPLEMENTATION_PIPELINE_STAGE_FAILED_DISPATCH]: "Failed dispatch",
  [IMPLEMENTATION_PIPELINE_STAGE_COMPLETED_WITH_EVIDENCE]: "Completed + evidence",
  [IMPLEMENTATION_PIPELINE_STAGE_REVIEW_PENDING]: "Review pending",
  [IMPLEMENTATION_PIPELINE_STAGE_APPROVED]: "Approved",
  [IMPLEMENTATION_PIPELINE_STAGE_REWORK]: "Rework",
});

const IMPLEMENTATION_PIPELINE_STAGE_ORDER = Object.freeze([
  IMPLEMENTATION_PIPELINE_STAGE_CREATED,
  IMPLEMENTATION_PIPELINE_STAGE_DISPATCHED,
  IMPLEMENTATION_PIPELINE_STAGE_RUNNING,
  IMPLEMENTATION_PIPELINE_STAGE_FAILED_DISPATCH,
  IMPLEMENTATION_PIPELINE_STAGE_COMPLETED_WITH_EVIDENCE,
  IMPLEMENTATION_PIPELINE_STAGE_REVIEW_PENDING,
  IMPLEMENTATION_PIPELINE_STAGE_APPROVED,
  IMPLEMENTATION_PIPELINE_STAGE_REWORK,
]);

const SEVERITY_GREEN = "green";
const SEVERITY_YELLOW = "yellow";
const SEVERITY_RED = "red";
const SEVERITY_RANK = Object.freeze({
  [SEVERITY_RED]: 0,
  [SEVERITY_YELLOW]: 1,
  [SEVERITY_GREEN]: 2,
});

const HEALTH_WORD_BY_LEVEL = Object.freeze({
  [SEVERITY_GREEN]: "All systems healthy",
  [SEVERITY_YELLOW]: "Attention needed",
  [SEVERITY_RED]: "Operator action required",
});

const NOTE_KEYWORD_RED = /\b(unresolvable|exited|unavailable)\b/i;
const NOTE_KEYWORD_YELLOW = /\b(will fail|stale|missing|blocker|no heartbeat)\b/i;

// ─── Pure helpers ────────────────────────────────────────────────────────

function fmtTime(d) {
  const date = (d instanceof Date) ? d : new Date(d);
  if (!Number.isFinite(date.getTime())) return "—";
  const t = date.toLocaleTimeString("en-US", { hour12: false });
  const tz = date.toLocaleTimeString("en-US", { hour12: false, timeZoneName: "short" }).split(" ").pop();
  return `${t} ${tz}`;
}

function fmtAge(s) {
  if (s == null || !Number.isFinite(s)) return "—";
  const v = Math.max(0, Math.floor(s));
  if (v < 60) return `${v}s`;
  if (v < 3600) return `${Math.floor(v/60)}m ${v%60}s`;
  return `${Math.floor(v/3600)}h ${Math.floor((v%3600)/60)}m`;
}

function ageMsSince(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((Date.now() - ms) / 1000));
}

function ageIsoSince(iso) {
  if (typeof iso !== "string" || iso.length === 0) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((Date.now() - ms) / 1000));
}

function fmtIntervalLabel(seconds) {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds/60)}m`;
  return "1h";
}

// ─── Health aggregation (collect-then-classify) ──────────────────────────

function noteSeverity(note) {
  if (NOTE_KEYWORD_RED.test(note)) return SEVERITY_RED;
  if (NOTE_KEYWORD_YELLOW.test(note)) return SEVERITY_YELLOW;
  return SEVERITY_YELLOW;
}

function computeHealth(report, lastFetchFailed) {
  const reasons = [];
  const seen = new Set();
  const push = (severity, text) => {
    if (!text) return;
    const key = `${severity}|${text}`;
    if (seen.has(key)) return;
    seen.add(key);
    reasons.push({ severity, text });
  };

  if (!report) {
    if (lastFetchFailed) push(SEVERITY_YELLOW, "last fetch failed");
    return { level: lastFetchFailed ? SEVERITY_YELLOW : SEVERITY_GREEN, reasons };
  }

  const counts = report.workers.livenessStateCounts;
  const live  = counts[LIVENESS_STATE_HEARTBEAT_LIVE]  || 0;
  const stale = counts[LIVENESS_STATE_HEARTBEAT_STALE] || 0;
  const hint  = counts[LIVENESS_STATE_LAUNCHER_HINT]   || 0;
  const off   = counts[LIVENESS_STATE_NOT_LIVE]        || 0;
  const registered = report.workers.registeredCount;

  // RED rules
  const unresolvable = report.tasks.tasks.filter(t => t.resolvable === false);
  if (unresolvable.length > 0) {
    push(SEVERITY_RED, `${unresolvable.length} task${unresolvable.length>1?"s":""} unresolvable from front door`);
  }
  if (report.bridge.runtimeContainer.status !== RUNTIME_STATUS_RUNNING) {
    push(SEVERITY_RED, `runtime container is ${report.bridge.runtimeContainer.status}`);
  }

  // YELLOW rules
  if (stale > 0) push(SEVERITY_YELLOW, `${stale} worker${stale>1?"s":""} heartbeat_stale`);
  if (hint  > 0) push(SEVERITY_YELLOW, `${hint} worker${hint>1?"s":""} launcher_hint`);
  if (off   > 0) push(SEVERITY_YELLOW, `${off} worker${off>1?"s":""} not_live`);
  if (live === 0 && registered > 0) push(SEVERITY_YELLOW, "no workers heartbeat_live");

  const staleBridgeCount = report.bridge.staleBridges.length;
  if (staleBridgeCount > 0) {
    push(SEVERITY_YELLOW, `${staleBridgeCount} stale bridge${staleBridgeCount>1?"s":""} — restart Claude Desktop`);
  }

  const blockedResolvable = report.tasks.tasks.filter(t => t.resolvable && (t.lifecycleBlockers||[]).length > 0).length;
  if (blockedResolvable > 0) {
    push(SEVERITY_YELLOW, `${blockedResolvable} task${blockedResolvable>1?"s":""} with lifecycle blockers`);
  }

  // Cross-reference: assigned_to that doesn't match a live worker
  const allAgentIds = new Set(report.workers.workers.map(w => w.agent_id));
  const liveAgentIds = new Set(
    report.workers.workers
      .filter(w => w.livenessState === LIVENESS_STATE_HEARTBEAT_LIVE)
      .map(w => w.agent_id),
  );
  const ghost = report.tasks.tasks.filter(t => t.assigned_to && !allAgentIds.has(t.assigned_to)).length;
  if (ghost > 0) {
    push(SEVERITY_RED, `${ghost} task${ghost>1?"s":""} assigned to unknown agent_id`);
  }
  const orphan = report.tasks.tasks.filter(t => t.assigned_to && allAgentIds.has(t.assigned_to) && !liveAgentIds.has(t.assigned_to)).length;
  if (orphan > 0) {
    push(SEVERITY_YELLOW, `${orphan} task${orphan>1?"s":""} assigned to non-live worker`);
  }

  if (lastFetchFailed) push(SEVERITY_YELLOW, "last fetch failed");

  // First-party CLI notes — surfaced (deduped against rule-based reasons by `seen`).
  const allNotes = [
    ...(report.workers.notes || []),
    ...(report.tasks.notes   || []),
    ...(report.ledgers.notes || []),
    ...(report.bridge.notes  || []),
  ];
  for (const n of allNotes) push(noteSeverity(n), n);

  // Pick level
  let level = SEVERITY_GREEN;
  if (reasons.some(r => r.severity === SEVERITY_RED)) level = SEVERITY_RED;
  else if (reasons.some(r => r.severity === SEVERITY_YELLOW)) level = SEVERITY_YELLOW;
  if (reasons.length === 0) reasons.push({ severity: SEVERITY_GREEN, text: "all four sections healthy" });

  reasons.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  return { level, reasons };
}

// ─── DOM helpers ─────────────────────────────────────────────────────────

function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class")        node.className = v;
      else if (k === "style")   Object.assign(node.style, v);
      else if (k === "dataset") for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = dv;
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === "html")    node.innerHTML = v;
      else if (typeof v === "boolean") node.toggleAttribute(k, v);
      else                      node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) for (const c of child) { if (c != null && c !== false) node.appendChild(c instanceof Node ? c : document.createTextNode(String(c))); }
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
  return node;
}

function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

// ─── App state ───────────────────────────────────────────────────────────

const state = {
  report: null,
  graph: null,
  project: null,
  lastFetch: null,
  lastFailedAt: null,
  fetchErr: null,
  fetchFailed: false,
  intervalSeconds: DEFAULT_POLL_INTERVAL_SECONDS,
  graphHistoryLimit: DEFAULT_GRAPH_HISTORY_LIMIT,
  graphNeighborhoodLimit: DEFAULT_GRAPH_NEIGHBORHOOD_LIMIT,
  graphHistoryWindowSeconds: null,
  graphHistoryType: "all",
  graphHistorySource: "all",
  graphReplayPaused: false,
  graphReplaySpeed: 1,
  graphReplayIndex: null,
  graphLiveConnected: false,
  graphLiveError: null,
  graphLiveLastEventAt: null,
  graphLiveQueue: [],
  selectedGraphNodeId: null,
  paused: false,
  reasonsExpanded: false,
  taskSignatures: new Map(),
  flashIds: new Set(),
  flashTimeoutId: null,
};

let pollTimerId = null;
let graphEventSource = null;
let graphQueueDrainTimerId = null;
let graphStreamRefreshTimerId = null;
let graphStreamUrl = null;

// ─── Fetch ───────────────────────────────────────────────────────────────

async function fetchJson(path) {
  let response;
  try {
    response = await fetch(path, { headers: { Accept: "application/json" } });
  } catch (err) {
    return { ok: false, error: `dashboard server unreachable (${err && err.message ? err.message : String(err)})` };
  }
  let payload;
  try {
    payload = await response.json();
  } catch (err) {
    return { ok: false, error: `dashboard server returned non-JSON (HTTP ${response.status})` };
  }
  if (!response.ok || payload.error) {
    const detail = payload && payload.error ? payload.error : `HTTP ${response.status}`;
    return { ok: false, error: detail };
  }
  return { ok: true, payload };
}

async function fetchStatus() {
  const result = await fetchJson(API_STATUS_PATH);
  if (!result.ok) return result;
  if (!result.payload.status) {
    return { ok: false, error: "dashboard server returned an empty status payload" };
  }
  return { ok: true, status: result.payload.status };
}

function buildGraphQueryParams() {
  const params = new URLSearchParams();
  params.set("history_limit", String(state.graphHistoryLimit));
  params.set("neighborhood_limit", String(state.graphNeighborhoodLimit));
  if (state.selectedGraphNodeId) params.set("node_id", state.selectedGraphNodeId);
  if (state.project) params.set("project", state.project);
  if (state.graphHistoryWindowSeconds != null) {
    params.set("history_since", new Date(Date.now() - state.graphHistoryWindowSeconds * 1000).toISOString());
  }
  if (state.graphHistoryType !== "all") params.set("history_type", state.graphHistoryType);
  if (state.graphHistorySource !== "all") params.set("history_source", state.graphHistorySource);
  return params;
}

async function fetchGraph() {
  const result = await fetchJson(`${API_GRAPH_PATH}?${buildGraphQueryParams().toString()}`);
  if (!result.ok) return result;
  if (!result.payload.graph) {
    return { ok: false, error: "dashboard server returned an empty graph payload" };
  }
  return { ok: true, graph: result.payload.graph };
}

function currentGraphStreamOffset() {
  const history = state.graph && state.graph.history ? state.graph.history : null;
  const loadedEvents = Array.isArray(history?.events) ? history.events.length : 0;
  return typeof history?.next_offset === "number" ? history.next_offset : loadedEvents;
}

function recomputeGraphMetrics(graph) {
  const historyEvents = Array.isArray(graph?.history?.events) ? graph.history.events : [];
  const counts = graph?.snapshot?.counts || {};
  const visibleEventCount = Object.values(counts).reduce((sum, value) => sum + Number(value || 0), 0);
  return {
    coverage_gap_count: Number(graph?.gaps?.counts?.unbridged_doc_nodes || 0) + Number(graph?.gaps?.counts?.unbridged_code_nodes || 0),
    history_event_count: historyEvents.length,
    history_source_count: new Set(historyEvents.map((event) => event && event.source).filter(Boolean)).size,
    history_type_count: new Set(historyEvents.map((event) => event && event.type).filter(Boolean)).size,
    visible_event_count: visibleEventCount,
  };
}

function scheduleGraphRefresh() {
  if (graphStreamRefreshTimerId !== null) return;
  graphStreamRefreshTimerId = setTimeout(() => {
    graphStreamRefreshTimerId = null;
    refreshNow();
  }, 250);
}

function graphReplayDelayMs() {
  return Math.max(125, Math.round(1000 / Math.max(0.25, Number(state.graphReplaySpeed) || 1)));
}

function scheduleGraphQueueDrain() {
  if (graphQueueDrainTimerId !== null) return;
  graphQueueDrainTimerId = setTimeout(() => {
    graphQueueDrainTimerId = null;
    drainGraphLiveQueue();
  }, graphReplayDelayMs());
}

function drainGraphLiveQueue() {
  if (state.graphReplayPaused || state.graphLiveQueue.length === 0) {
    if (graphQueueDrainTimerId !== null) {
      clearTimeout(graphQueueDrainTimerId);
      graphQueueDrainTimerId = null;
    }
    return;
  }

  const nextBatch = state.graphLiveQueue.shift();
  if (nextBatch) {
    applyGraphBatch(nextBatch);
  }
  if (state.graphLiveQueue.length > 0) {
    scheduleGraphQueueDrain();
  }
}

function enqueueGraphBatch(batch) {
  state.graphLiveQueue.push(batch);
  if (!state.graphReplayPaused) {
    if (state.graphLiveQueue.length === 1) {
      drainGraphLiveQueue();
    } else {
      scheduleGraphQueueDrain();
    }
  }
  render();
}

function applyGraphBatch(batch) {
  if (!state.graph || !batch || !Array.isArray(batch.events)) return;
  const history = state.graph.history || { events: [] };
  const existingIds = new Set((Array.isArray(history.events) ? history.events : []).map((event) => event && event.event_id).filter(Boolean));
  const appended = batch.events.filter((event) => event && event.event_id && !existingIds.has(event.event_id));
  state.graph.history = {
    ...history,
    ...batch,
    events: [...(Array.isArray(history.events) ? history.events : []), ...appended],
  };
  state.graph.metrics = recomputeGraphMetrics(state.graph);
  state.graphLiveLastEventAt = new Date();
  render();
  scheduleGraphRefresh();
}

function closeGraphStream() {
  if (graphEventSource) {
    graphEventSource.close();
    graphEventSource = null;
  }
  if (graphQueueDrainTimerId !== null) {
    clearTimeout(graphQueueDrainTimerId);
    graphQueueDrainTimerId = null;
  }
  graphStreamUrl = null;
  state.graphLiveConnected = false;
}

function ensureGraphStream() {
  if (state.paused || !state.graph) {
    closeGraphStream();
    return;
  }

  const params = buildGraphQueryParams();
  params.set("offset", String(currentGraphStreamOffset()));
  const nextUrl = `${API_GRAPH_STREAM_PATH}?${params.toString()}`;
  if (graphEventSource && graphStreamUrl === nextUrl) {
    return;
  }

  closeGraphStream();
  graphStreamUrl = nextUrl;
  state.graphLiveError = null;

  const source = new EventSource(nextUrl);
  graphEventSource = source;
  source.addEventListener("graph_stream_open", () => {
    state.graphLiveConnected = true;
    state.graphLiveError = null;
    render();
  });
  source.addEventListener("graph_batch", (event) => {
    state.graphLiveConnected = true;
    state.graphLiveError = null;
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch {
      state.graphLiveError = "live graph stream returned invalid JSON";
      render();
      return;
    }
    enqueueGraphBatch(payload);
  });
  source.addEventListener("graph_error", (event) => {
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch {
      payload = null;
    }
    state.graphLiveConnected = false;
    state.graphLiveError = payload && payload.message ? payload.message : "live graph stream failed";
    render();
    closeGraphStream();
  });
  source.onerror = () => {
    state.graphLiveConnected = false;
    state.graphLiveError = state.graphLiveError || "live graph stream disconnected";
    render();
  };
}

async function tickPoll() {
  const [statusResult, graphResult] = await Promise.all([fetchStatus(), fetchGraph()]);
  if (statusResult.ok) {
    state.report = statusResult.status;
    state.project = statusResult.status.project;
    state.lastFetch = new Date();
    state.fetchFailed = false;
    state.fetchErr = null;
    updateChangedTaskFlash(statusResult.status.tasks.tasks);
  } else {
    state.fetchFailed = true;
    state.fetchErr = statusResult.error;
    state.lastFailedAt = new Date();
  }

  if (graphResult.ok) {
    state.graph = graphResult.graph;
    const historyEvents = Array.isArray(graphResult.graph?.history?.events) ? graphResult.graph.history.events : [];
    if (state.graphReplayIndex != null && historyEvents.length > 0) {
      state.graphReplayIndex = Math.min(state.graphReplayIndex, historyEvents.length - 1);
    }
    ensureGraphStream();
  } else if (!state.fetchErr) {
    state.fetchErr = graphResult.error;
  }

  render();
}

function updateChangedTaskFlash(tasks) {
  const next = new Map();
  const flash = new Set();
  for (const t of tasks) {
    const cats = (t.lifecycleBlockers || []).map(b => b.category).slice().sort().join(",");
    const pfStatus = t.dispatch_preflight ? t.dispatch_preflight.status : "";
    const sig = `${t.status}|${t.resolvable}|${cats}|${t.assigned_to || ""}|${pfStatus}`;
    next.set(t.task_id, sig);
    const prevSig = state.taskSignatures.get(t.task_id);
    if (prevSig != null && prevSig !== sig) flash.add(t.task_id);
  }
  state.taskSignatures = next;
  state.flashIds = flash;
  if (state.flashTimeoutId !== null) {
    clearTimeout(state.flashTimeoutId);
    state.flashTimeoutId = null;
  }
  if (flash.size > 0) {
    state.flashTimeoutId = setTimeout(() => {
      state.flashIds = new Set();
      state.flashTimeoutId = null;
      render();
    }, FLASH_DURATION_MS);
  }
}

function startPolling() {
  stopPolling();
  if (state.paused) return;
  pollTimerId = setInterval(tickPoll, state.intervalSeconds * 1000);
  ensureGraphStream();
}

function stopPolling() {
  if (pollTimerId !== null) {
    clearInterval(pollTimerId);
    pollTimerId = null;
  }
  closeGraphStream();
}

function refreshNow() { tickPoll(); }

function setIntervalSeconds(sec) {
  if (!Number.isInteger(sec) || sec < MIN_POLL_INTERVAL_SECONDS || sec > MAX_POLL_INTERVAL_SECONDS) return;
  state.intervalSeconds = sec;
  startPolling();
  render();
}

function togglePause() {
  state.paused = !state.paused;
  if (state.paused) stopPolling();
  else startPolling();
  render();
}

function setGraphHistoryLimit(limit) {
  if (!Number.isInteger(limit) || limit < 1) return;
  state.graphHistoryLimit = limit;
  state.graphReplayIndex = null;
  refreshNow();
}

function setGraphNeighborhoodLimit(limit) {
  if (!Number.isInteger(limit) || limit < 1) return;
  state.graphNeighborhoodLimit = limit;
  refreshNow();
}

function setGraphHistoryWindow(seconds) {
  state.graphHistoryWindowSeconds = seconds;
  state.graphReplayIndex = null;
  refreshNow();
}

function setGraphHistoryType(type) {
  state.graphHistoryType = type;
  state.graphReplayIndex = null;
  refreshNow();
}

function setGraphHistorySource(source) {
  state.graphHistorySource = source;
  state.graphReplayIndex = null;
  refreshNow();
}

function setGraphReplaySpeed(speed) {
  if (![0.5, 1, 2, 4].includes(speed)) return;
  state.graphReplaySpeed = speed;
  if (!state.graphReplayPaused && state.graphLiveQueue.length > 0) {
    drainGraphLiveQueue();
  }
  render();
}

function toggleGraphReplayPause() {
  state.graphReplayPaused = !state.graphReplayPaused;
  if (!state.graphReplayPaused && state.graphLiveQueue.length > 0) {
    drainGraphLiveQueue();
  }
  render();
}

function stepGraphReplay(delta) {
  const events = Array.isArray(state.graph?.history?.events) ? state.graph.history.events : [];
  if (events.length === 0) return;
  const current = state.graphReplayIndex == null ? events.length - 1 : state.graphReplayIndex;
  const next = Math.max(0, Math.min(events.length - 1, current + delta));
  state.graphReplayIndex = next;
  render();
}

function currentReplayEvents(events) {
  if (!Array.isArray(events)) return [];
  if (state.graphReplayIndex == null) return events.slice(0, state.graphHistoryLimit);
  return events.slice(0, Math.min(events.length, state.graphReplayIndex + 1));
}

function graphSourceFilters(history) {
  const dynamicSources = Array.isArray(history?.events)
    ? history.events
        .map((event) => typeof event?.source === "string" ? event.source.trim() : "")
        .filter((value) => value.length > 0)
    : [];
  return [...new Set([...DEFAULT_GRAPH_SOURCE_FILTERS, ...dynamicSources])];
}

function selectGraphNode(nodeId) {
  state.selectedGraphNodeId = nodeId || null;
  refreshNow();
}

// ─── Render ──────────────────────────────────────────────────────────────

function copyableCmd(cmdText) {
  const code = el("code", null, cmdText);
  const btn = el("button", {
    class: "dc-cmd__copy",
    "aria-label": "copy command",
    title: "copy to clipboard",
  }, "copy");
  btn.addEventListener("click", async () => {
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(cmdText);
        copied = true;
      }
    } catch { copied = false; }
    btn.textContent = copied ? "copied" : "copy failed";
    setTimeout(() => { btn.textContent = "copy"; }, COPY_FEEDBACK_MS);
  });
  return el("span", { class: "dc-cmd" }, code, btn);
}

function renderTopbar(project) {
  return el("div", { class: "dc-topbar" },
    el("img", { src: "assets/logo.svg", class: "dc-logo", alt: "" }),
    el("div", { class: "dc-wordmark" },
      el("span", { class: "dc-wordmark__title" }, "datacore · observability"),
      el("span", { class: "dc-wordmark__sub" },
        "read-only projection of ",
        el("b", null, "datacore status --json"),
      ),
    ),
    el("div", { class: "dc-topbar__spacer" }),
    el("div", { class: "dc-topbar__meta" },
      el("span", null, "project"),
      el("code", null, project || "—"),
      el("span", null, "·"),
      el("span", null, "scope"),
      el("code", null, "read-only"),
    ),
  );
}

function pillLevel(report) {
  if (!report) return { worker: SEVERITY_GREEN, task: SEVERITY_GREEN, ledger: SEVERITY_GREEN, bridge: SEVERITY_GREEN };
  const counts = report.workers.livenessStateCounts;
  const total = report.workers.registeredCount;
  const worker = total === 0
    ? SEVERITY_YELLOW
    : (counts[LIVENESS_STATE_HEARTBEAT_LIVE] === 0
        ? SEVERITY_YELLOW
        : ((counts[LIVENESS_STATE_HEARTBEAT_STALE] + counts[LIVENESS_STATE_LAUNCHER_HINT] + counts[LIVENESS_STATE_NOT_LIVE]) > 0
            ? SEVERITY_YELLOW
            : SEVERITY_GREEN));
  const taskUnres = report.tasks.tasks.filter(t => t.resolvable === false).length;
  const taskBlocked = report.tasks.tasks.filter(t => (t.lifecycleBlockers||[]).length > 0).length;
  const task = taskUnres > 0 ? SEVERITY_RED : (taskBlocked > 0 ? SEVERITY_YELLOW : SEVERITY_GREEN);
  const ledger = SEVERITY_GREEN;
  const bridge = report.bridge.runtimeContainer.status !== RUNTIME_STATUS_RUNNING
    ? SEVERITY_RED
    : (report.bridge.staleBridges.length > 0 ? SEVERITY_YELLOW : SEVERITY_GREEN);
  return { worker, task, ledger, bridge };
}

function renderHero(report, health) {
  const { level, reasons } = health;
  const word = HEALTH_WORD_BY_LEVEL[level];
  const visible = state.reasonsExpanded ? reasons : reasons.slice(0, VISIBLE_REASONS_DEFAULT);
  const hiddenCount = reasons.length - visible.length;

  const reasonsList = el("ul", { class: "dc-reasons" });
  for (const r of visible) {
    const cls = r.severity === SEVERITY_GREEN ? "dc-reasons__ok" : `dc-reasons__${r.severity}`;
    reasonsList.appendChild(el("li", { class: cls }, r.text));
  }
  if (hiddenCount > 0) {
    reasonsList.appendChild(el("li", null,
      el("button", {
        class: "dc-reasons__more",
        onClick: () => { state.reasonsExpanded = true; render(); },
      }, `+ ${hiddenCount} more reason${hiddenCount > 1 ? "s" : ""}`),
    ));
  } else if (state.reasonsExpanded && reasons.length > VISIBLE_REASONS_DEFAULT) {
    reasonsList.appendChild(el("li", null,
      el("button", {
        class: "dc-reasons__more",
        onClick: () => { state.reasonsExpanded = false; render(); },
      }, "collapse"),
    ));
  }

  const counts = report ? report.workers.livenessStateCounts : { heartbeat_live: 0, heartbeat_stale: 0, launcher_hint: 0, not_live: 0 };
  const total = report ? report.workers.registeredCount : 0;
  const taskUnres = report ? report.tasks.tasks.filter(t => t.resolvable === false).length : 0;
  const taskBlocked = report ? report.tasks.tasks.filter(t => (t.lifecycleBlockers||[]).length > 0).length : 0;
  const levels = pillLevel(report);

  return el("div", { class: "dc-hero" },
    el("div", { class: "dc-hero__main" },
      el("div", { class: "dc-hero__line1", role: "status", "aria-live": "polite" },
        el("span", {
          class: `dc-status-dot dc-status-dot--${level}`,
          "aria-label": `status: ${word}`,
          role: "img",
        }),
        el("div", { class: "dc-status-label" },
          el("span", { class: `dc-status-word--${level}` }, word),
          el("small", null, "aggregated from workers, tasks, ledgers, bridge"),
        ),
      ),
      reasonsList,
    ),
    el("div", { class: "dc-pills" },
      pill(levels.worker, "Workers", total, total === 0
        ? "no workers registered"
        : `live ${counts.heartbeat_live} · stale ${counts.heartbeat_stale} · hint ${counts.launcher_hint} · off ${counts.not_live}`),
      pill(levels.task, "Tasks", report ? report.tasks.activeCount : 0,
        taskUnres > 0
          ? `${taskUnres} unresolvable from front door`
          : taskBlocked > 0
            ? `${taskBlocked} with lifecycle blockers`
            : `${report ? report.tasks.executorProfileCount : 0} executor profiles`),
      pill(levels.ledger, "Ledgers", report ? report.ledgers.totalCount : 0,
        `${report ? report.ledgers.openCount : 0} ledger${report && report.ledgers.openCount === 1 ? "" : "s"} with open items`),
      pill(levels.bridge, "Bridge", report ? report.bridge.bridges.length : 0,
        report
          ? (report.bridge.runtimeContainer.status === RUNTIME_STATUS_RUNNING
              ? (report.bridge.staleBridges.length > 0 ? "stale bridge — restart Claude Desktop" : "runtime running · bridges fresh")
              : `runtime ${report.bridge.runtimeContainer.status}`)
          : "—"),
    ),
  );
}

function pill(level, head, value, unit) {
  return el("div", { class: `dc-pill dc-pill--${level}` },
    el("div", { class: "dc-pill__head" }, head),
    el("div", { class: "dc-pill__value" }, String(value)),
    el("div", { class: "dc-pill__detail" }, unit),
  );
}

function renderRefreshBar() {
  const project = state.project || "project not configured";
  const intervalLabel = fmtIntervalLabel(state.intervalSeconds);

  const presetGroup = el("div", {
    class: "dc-refresh__interval",
    role: "group",
    "aria-label": "polling interval",
  });
  for (const sec of POLL_PRESETS_SECONDS) {
    const btn = el("button", {
      "aria-pressed": String(state.intervalSeconds === sec),
      onClick: () => setIntervalSeconds(sec),
    }, fmtIntervalLabel(sec));
    presetGroup.appendChild(btn);
  }

  return el("div", { class: "dc-refresh" },
    el("span", { class: `dc-refresh__indicator${state.paused ? " dc-refresh__indicator--paused" : ""}` }),
    el("span", null, "last refresh:"),
    el("span", { class: "dc-refresh__time" },
      el("code", null, state.lastFetch ? fmtTime(state.lastFetch) : "—"),
    ),
    el("span", { style: { color: "var(--mb-fg-meta)" } }, "·"),
    el("span", null, state.paused ? "paused" : `polling every ${intervalLabel}`),
    el("div", { class: "dc-refresh__spacer" }),
    el("span", { class: "dc-refresh__cli", title: "The literal CLI invocation that produced this view" },
      el("code", null, `datacore status --project ${project} --json`),
    ),
    presetGroup,
    el("button", { class: "dc-refresh__btn", onClick: togglePause, title: "Space" },
      state.paused ? "▶ resume" : "❙❙ pause"),
    el("button", { class: "dc-refresh__btn dc-refresh__btn--primary", onClick: refreshNow, title: "r" },
      "refresh now"),
  );
}

function renderRefreshBanner() {
  if (!state.fetchFailed || !state.lastFailedAt) return null;
  return el("div", { class: "dc-refresh__banner", role: "alert" },
    el("span", { style: { fontWeight: 600 } }, "refresh failed"),
    el("span", null, "at ", el("code", null, fmtTime(state.lastFailedAt))),
    el("span", { style: { color: "#9a3412" } }, "—"),
    el("span", null, el("code", null, state.fetchErr || "unknown error")),
    state.lastFetch && el("span", { style: { color: "#9a3412", marginLeft: "auto" } },
      "showing prior snapshot from ", el("code", null, fmtTime(state.lastFetch))),
  );
}

function renderWorkersCard(workers) {
  const head = el("div", { class: "dc-card__head" },
    el("div", { class: "dc-card__title" }, "Workers"),
    el("div", { class: "dc-card__count" }, `${workers.registeredCount} registered`),
    el("div", { class: "dc-card__head-spacer" }),
    el("div", { class: "dc-card__head-meta" }, "get_workers"),
  );

  if (workers.registeredCount === 0) {
    return el("div", { class: "dc-card" }, head, emptyState("no workers registered", "run the launcher: ./start-datacore-local.sh"));
  }

  const counts = workers.livenessStateCounts;
  const total = Math.max(workers.registeredCount, 1);
  const bar = el("div", { class: "dc-bar", "aria-hidden": "true" });
  const segs = [
    [counts[LIVENESS_STATE_HEARTBEAT_LIVE], "live"],
    [counts[LIVENESS_STATE_HEARTBEAT_STALE], "stale"],
    [counts[LIVENESS_STATE_LAUNCHER_HINT], "hint"],
    [counts[LIVENESS_STATE_NOT_LIVE], "notlive"],
  ];
  for (const [n, klass] of segs) {
    if (n > 0) bar.appendChild(el("span", { class: `dc-bar__seg dc-bar__seg--${klass}`, style: { flex: String(n / total) } }));
  }

  const legend = el("div", { class: "dc-legend", "aria-hidden": "true" },
    legendItem("live", counts[LIVENESS_STATE_HEARTBEAT_LIVE], LIVENESS_STATE_HEARTBEAT_LIVE),
    legendItem("stale", counts[LIVENESS_STATE_HEARTBEAT_STALE], LIVENESS_STATE_HEARTBEAT_STALE),
    legendItem("hint", counts[LIVENESS_STATE_LAUNCHER_HINT], LIVENESS_STATE_LAUNCHER_HINT),
    legendItem("notlive", counts[LIVENESS_STATE_NOT_LIVE], LIVENESS_STATE_NOT_LIVE),
  );

  const body = el("div", { class: "dc-card__body" });
  for (const w of workers.workers) body.appendChild(renderWorkerRow(w));

  return el("div", { class: "dc-card" }, head, bar, legend, body);
}

function legendItem(klass, count, label) {
  return el("span", { class: "dc-legend__item" },
    el("span", { class: `dc-legend__dot dc-legend__dot--${klass}` }),
    el("b", null, String(count)),
    el("code", null, label),
  );
}

function renderWorkerRow(w) {
  const klass = STATE_CLASS_BY_LIVENESS[w.livenessState] || "live";
  const isStale = klass !== "live";
  const ageS = ageIsoSince(w.last_heartbeat_at);

  const row = el("div", { class: `dc-row dc-row--worker dc-row--state-${klass}` },
    el("span", { class: "dc-row__leftbar", "aria-hidden": "true" }),
    el("div", { style: { minWidth: "0" } },
      el("div", { class: "dc-row__id", title: w.agent_id }, w.agent_id),
      el("div", { class: "dc-row__sub" }, w.model_alias || ""),
    ),
    el("span", { class: "dc-row__cli" }, w.cli || ""),
    el("span", { class: `dc-row__state dc-state--${klass}` }, w.livenessState || "unknown"),
    el("span", { class: `dc-row__hb${isStale ? " dc-row__hb--stale" : ""}` },
      ageS == null ? "—" : `${fmtAge(ageS)} ago`),
  );
  if (w.livenessReason) {
    row.appendChild(el("div", {
      style: {
        gridColumn: "2 / -1",
        fontSize: "10.5px",
        color: "var(--mb-fg-meta)",
        marginTop: "2px",
        fontFamily: "var(--mb-font-mono)",
      },
    }, "↳ ", w.livenessReason));
  }
  return row;
}

function renderTasksCard(tasks, workers) {
  const head = el("div", { class: "dc-card__head" },
    el("div", { class: "dc-card__title" }, "Tasks"),
    el("div", { class: "dc-card__count" },
      el("b", null, String(tasks.activeCount)), ` active · ${tasks.executorProfileCount} executor profiles`),
    el("div", { class: "dc-card__head-spacer" }),
    el("div", { class: "dc-card__head-meta" }, "get_task_team_state"),
  );

  if (tasks.tasks.length === 0) {
    return el("div", { class: "dc-card" }, head, emptyState("no active tasks", "front door is idle"));
  }

  const allAgentIds = new Set(workers.map(w => w.agent_id));
  const liveAgentIds = new Set(workers.filter(w => w.livenessState === LIVENESS_STATE_HEARTBEAT_LIVE).map(w => w.agent_id));

  const body = el("div", { class: "dc-card__body" });
  for (const t of tasks.tasks) {
    const ghost = t.assigned_to ? !allAgentIds.has(t.assigned_to) : false;
    const mismatch = t.assigned_to ? (allAgentIds.has(t.assigned_to) && !liveAgentIds.has(t.assigned_to)) : false;
    body.appendChild(renderTaskRow(t, state.flashIds.has(t.task_id), mismatch, ghost));
  }
  return el("div", { class: "dc-card" }, head, body);
}

function renderImplementationPipelineCard(pipeline) {
  const head = el("div", { class: "dc-card__head" },
    el("div", { class: "dc-card__title" }, "Implementation pipeline"),
    el("div", { class: "dc-card__count" },
      el("b", null, String(pipeline.totalCount)), " implementation tasks"),
    el("div", { class: "dc-card__head-spacer" }),
    el("div", { class: "dc-card__head-meta" }, "front_door_briefing + task_team_states"),
  );

  if (!pipeline || pipeline.totalCount === 0) {
    return el("div", { class: "dc-card dc-card--pipeline" }, head,
      emptyState("no implementation tasks in flight", "pipeline columns appear when impl tasks are active"));
  }

  const board = el("div", { class: "dc-pipeline" });
  for (const stage of IMPLEMENTATION_PIPELINE_STAGE_ORDER) {
    const column = pipeline.columns.find((entry) => entry.stage === stage)
      || { stage, entries: [] };
    const col = el("div", { class: "dc-pipeline__col" },
      el("div", { class: "dc-pipeline__col-head" },
        el("span", { class: "dc-pipeline__col-title" }, IMPLEMENTATION_PIPELINE_STAGE_LABELS[stage] || stage),
        el("span", { class: "dc-pipeline__col-count" }, String(column.entries.length)),
      ),
    );
    const body = el("div", { class: "dc-pipeline__col-body" });
    if (column.entries.length === 0) {
      body.appendChild(el("div", { class: "dc-pipeline__empty" }, "—"));
    } else {
      for (const entry of column.entries) {
        body.appendChild(el("div", { class: "dc-pipeline__task" },
          el("div", { class: "dc-pipeline__task-id" }, entry.task_id),
          el("div", { class: "dc-pipeline__task-meta" },
            [entry.status, entry.assigned_to].filter(Boolean).join(" · ") || "—"),
        ));
      }
    }
    col.appendChild(body);
    board.appendChild(col);
  }

  const notes = (pipeline.notes || []).length > 0
    ? el("div", { class: "dc-card__notes" },
      ...pipeline.notes.map((note) => el("div", { class: "dc-card__note" }, note)))
    : null;

  return el("div", { class: "dc-card dc-card--pipeline" }, head, board, notes);
}

function renderTaskRow(t, flash, assignmentMismatch, ghostAssignment) {
  const hasBlockers = (t.lifecycleBlockers || []).length > 0;
  const stateClass = !t.resolvable ? "notlive" : (hasBlockers ? "stale" : "");
  const cls = ["dc-row", "dc-row--task"];
  if (!t.resolvable) cls.push("dc-row--unresolvable");
  if (stateClass) cls.push(`dc-row--state-${stateClass}`);
  if (flash) cls.push("dc-row--flash");

  const main = el("div", { class: "dc-row--task__main" },
    el("div", { class: "dc-row--task__id-line" },
      el("span", { class: "dc-row__id" }, t.task_id),
      t.phase && el("span", { class: "dc-row__phase" }, t.phase),
      t.status && el("span", { class: "dc-row__status" }, "· ", t.status),
    ),
    t.resolutionHint && el("div", { class: "dc-row__hint" }, t.resolutionHint),
  );

  if (!t.resolvable) {
    main.appendChild(el("div", { class: "dc-row__cli-hint dc-row__cli-hint--stack" },
      el("div", null,
        el("span", { class: "dc-row__cli-prefix" }, "→"),
        el("span", null, "edit executor profiles: "),
        copyableCmd("$DATACORE_EXECUTOR_CONFIG_PATH"),
      ),
      el("div", null,
        el("span", { class: "dc-row__cli-prefix" }, "→"),
        el("span", null, "or call ", el("code", null, "request_task_action"), " via Claude Desktop"),
      ),
    ));
  }

  if (hasBlockers) {
    const blockers = el("div", { class: "dc-blockers" });
    for (const b of t.lifecycleBlockers) blockers.appendChild(renderBlocker(b));
    main.appendChild(blockers);
  }

  // dispatch_preflight (ADR 0021): inline a structured note for non-ok states
  // so operators see the reason and remediation alongside the task, not only
  // in the section-level health pipeline. Quiet on status:ok.
  const pf = t.dispatch_preflight;
  if (pf && pf.status !== PREFLIGHT_STATUS_OK) {
    const isBlocked = pf.status === PREFLIGHT_STATUS_BLOCKED;
    const noteClass = isBlocked ? "dc-row__cli-hint" : "dc-row__cli-hint";
    const labelText = `dispatch_preflight: ${pf.status}`;
    const node = el("div", { class: noteClass },
      el("span", { class: "dc-row__cli-prefix" }, "↳"),
      el("span", null, el("b", null, labelText)),
      pf.reason && el("span", { style: { color: "var(--mb-fg-meta)" } }, " — ", pf.reason),
    );
    main.appendChild(node);
    if (pf.remediation) {
      main.appendChild(el("div", { class: "dc-row__cli-hint" },
        el("span", { class: "dc-row__cli-prefix" }, "→"),
        el("span", null, "remediation: ", pf.remediation),
      ));
    }
  }

  const assigneeNode = el("span", {
    class: `dc-row__assignee${!t.assigned_to ? " dc-row__assignee--unassigned" : ""}`,
  }, t.assigned_to || "unassigned");
  if (ghostAssignment) {
    assigneeNode.appendChild(el("span", {
      class: "dc-row__assignee-flag dc-row__assignee-flag--ghost",
      title: "assigned_to does not match any registered agent_id",
    }, "unknown agent"));
  } else if (assignmentMismatch) {
    assigneeNode.appendChild(el("span", {
      class: "dc-row__assignee-flag",
      title: "assigned_to is registered but not heartbeat_live",
    }, "not live"));
  }

  return el("div", { class: cls.join(" ") },
    el("span", { class: "dc-row__leftbar", "aria-hidden": "true" }),
    main,
    el("span", { class: `dc-resolvable dc-resolvable--${t.resolvable ? "yes" : "no"}` },
      t.resolvable ? "resolvable" : "front-door blocked"),
    assigneeNode,
    el("span"),
  );
}

function renderBlocker(b) {
  const inner = el("div", null,
    el("div", null,
      el("span", { class: "dc-blocker__cat" }, b.category),
      el("span", { class: "dc-blocker__reason" }, b.reason),
    ),
  );

  if (b.missing_evidence || b.related_task_id) {
    const meta = el("div", { class: "dc-blocker__meta" });
    if (b.missing_evidence) {
      const span = el("span", null, el("b", null, "missing:"), " ");
      for (const e of b.missing_evidence) span.appendChild(el("code", { style: { marginRight: "4px" } }, e));
      meta.appendChild(span);
    }
    if (b.related_task_id) {
      meta.appendChild(el("span", null, el("b", null, "related:"), " ", el("code", null, b.related_task_id)));
    }
    inner.appendChild(meta);
  }
  if (b.escalation_reason) {
    inner.appendChild(el("div", { class: "dc-blocker__esc" }, "↳ escalation: ", b.escalation_reason));
  }

  return el("div", { class: `dc-blocker dc-blocker--${b.category}` },
    el("span", { class: "dc-blocker__glyph", "aria-hidden": "true" }, BLOCKER_GLYPH_BY_CATEGORY[b.category] || "•"),
    inner,
  );
}

function renderBridgeCard(bridge) {
  const rt = bridge.runtimeContainer;
  const staleByPid = new Map(bridge.staleBridges.map(s => [s.pid, s.skewSeconds]));

  const head = el("div", { class: "dc-card__head" },
    el("div", { class: "dc-card__title" }, "Bridge / Transport"),
    el("div", { class: "dc-card__count" }, `${bridge.bridges.length} `,
      el("code", { style: { fontFamily: "var(--mb-font-mono)", fontSize: "10.5px", color: "var(--mb-fg-soft)" } }, "mcp-remote")),
    el("div", { class: "dc-card__head-spacer" }),
    el("div", { class: "dc-card__head-meta" }, "front_door_briefing"),
  );

  const runtimeBlock = el("div", { class: "dc-bridge__runtime" },
    el("span", { class: `dc-bridge__runtime-status dc-bridge__runtime-status--${rt.status}` },
      `runtime · ${rt.status}`),
    el("div", { class: "dc-bridge__runtime-meta" },
      "started ",
      rt.startedAtMs
        ? el("time", { dateTime: new Date(rt.startedAtMs).toISOString() }, fmtTime(rt.startedAtMs))
        : el("time", null, "—"),
      el("span", { style: { color: "var(--mb-fg-meta)", margin: "0 6px" } }, "·"),
      el("span", null, "up ", el("b", null, fmtAge(ageMsSince(rt.startedAtMs)))),
    ),
  );

  const wrap = el("div", { class: "dc-bridge" }, runtimeBlock);

  if (bridge.staleBridges.length > 0) {
    const warn = el("div", { class: "dc-bridge__warn" },
      el("span", { class: "dc-bridge__warn-glyph", "aria-hidden": "true" }, "!"),
      el("div", null,
        el("b", null, "Stale bridge detected."),
        ` ${bridge.staleBridges.length} `,
        el("code", null, "mcp-remote"),
        ` process${bridge.staleBridges.length > 1 ? "es" : ""} started before the current Runtime container. `,
        el("span", { style: { color: "#9a3412" } }, "Restart Claude Desktop to refresh the bridge."),
        el("div", { class: "dc-row__cli-hint", style: { marginTop: "6px" } },
          el("span", { class: "dc-row__cli-prefix" }, "→"),
          copyableCmd(`osascript -e 'tell application "Claude" to quit' && open -a Claude`),
        ),
      ),
    );
    wrap.appendChild(warn);
  }

  if (rt.status !== RUNTIME_STATUS_RUNNING) {
    const warn = el("div", { class: "dc-bridge__warn dc-bridge__warn--red" },
      el("span", { class: "dc-bridge__warn-glyph", "aria-hidden": "true" }, "×"),
      el("div", null,
        el("b", null, `Runtime container is ${rt.status}.`),
        " ",
        el("span", { style: { color: "#7f1d1d" } }, "Front door is unavailable until restart."),
        el("div", { class: "dc-row__cli-hint", style: { marginTop: "6px" } },
          el("span", { class: "dc-row__cli-prefix" }, "→"),
          copyableCmd("./start-datacore-local.sh"),
        ),
      ),
    );
    wrap.appendChild(warn);
  }

  const procs = el("div", { class: "dc-bridge__processes" });
  for (const p of bridge.bridges) {
    const skew = staleByPid.get(p.pid);
    const isStale = skew != null;
    const procRow = el("div", { class: "dc-bridge__proc" },
      el("span", { class: `dc-bridge__proc-dot${isStale ? " dc-bridge__proc-dot--stale" : ""}`, "aria-hidden": "true" }),
      el("span", { class: "dc-bridge__proc-pid" }, `pid ${p.pid}`),
      el("span", { class: "dc-bridge__proc-time" },
        `started ${fmtTime(p.startedAtMs)} · up ${fmtAge(ageMsSince(p.startedAtMs))}`,
        isStale && el("span", { style: { color: "#9a3412" } }, ` · ${fmtAge(skew)} before runtime`),
      ),
      el("span", { class: `dc-bridge__proc-flag${isStale ? " dc-bridge__proc-flag--stale" : ""}` },
        isStale ? "stale" : "fresh"),
    );
    procs.appendChild(procRow);
  }
  wrap.appendChild(procs);

  return el("div", { class: "dc-card" }, head, wrap);
}

function edgeColorClass(type) {
  if (type === "bridge_edge") return "dc-graph-vis__edge--bridge";
  if (type === "doc_edge") return "dc-graph-vis__edge--doc";
  if (type === "code_edge") return "dc-graph-vis__edge--code";
  return "";
}

function nodeColorClass(type) {
  if (type === "doc_node") return "dc-graph-vis__node--doc";
  if (type === "code_node") return "dc-graph-vis__node--code";
  return "dc-graph-vis__node--neutral";
}

function renderNeighborhoodVisualization(neighborhood) {
  const wrap = el("div", { class: "dc-graph-vis" });
  const centerType = neighborhood.center && neighborhood.center.type ? neighborhood.center.type : "node";
  const center = el("button", {
    class: `dc-graph-vis__node dc-graph-vis__node--center ${nodeColorClass(centerType)}`,
    onClick: () => selectGraphNode(neighborhood.node_id),
    title: neighborhood.node_id,
  }, neighborhood.node_id);
  wrap.appendChild(center);

  const neighbors = Array.isArray(neighborhood.neighbor_nodes) ? neighborhood.neighbor_nodes : [];
  const edges = Array.isArray(neighborhood.adjacent_edges) ? neighborhood.adjacent_edges : [];
  const edgeByTarget = new Map();
  for (const edge of edges) {
    const fromNodeId = edge?.context?.from_node_id;
    const toNodeId = edge?.context?.to_node_id;
    const other = fromNodeId === neighborhood.node_id ? toNodeId : toNodeId === neighborhood.node_id ? fromNodeId : null;
    if (other) edgeByTarget.set(other, edge);
  }

  const ring = el("div", { class: "dc-graph-vis__ring" });
  for (const neighbor of neighbors) {
    const nodeId = neighbor?.context?.node_id || neighbor?.content || "node";
    const edge = edgeByTarget.get(nodeId);
    const cluster = el("div", { class: "dc-graph-vis__cluster" },
      edge ? el("div", { class: `dc-graph-vis__edge ${edgeColorClass(edge.type)}` }, edge.type.replace("_edge", "")) : null,
      el("button", {
        class: `dc-graph-vis__node ${nodeColorClass(neighbor.type)}`,
        onClick: () => selectGraphNode(nodeId),
        title: nodeId,
      }, nodeId),
    );
    ring.appendChild(cluster);
  }
  wrap.appendChild(ring);
  return wrap;
}

function renderGraphCard(graph) {
  const snapshot = graph && graph.snapshot ? graph.snapshot : null;
  const history = graph && graph.history ? graph.history : null;
  const gaps = graph && graph.gaps ? graph.gaps : null;
  const neighborhood = graph && graph.neighborhood ? graph.neighborhood : null;
  const metrics = graph && graph.metrics ? graph.metrics : null;

  const head = el("div", { class: "dc-card__head" },
    el("div", { class: "dc-card__title" }, "Graph"),
    el("div", { class: "dc-card__count" },
      snapshot
        ? `${metrics && typeof metrics.visible_event_count === "number" ? metrics.visible_event_count : (snapshot.counts ? Object.values(snapshot.counts).reduce((sum, n) => sum + Number(n || 0), 0) : 0)} visible graph events`
        : "graph unavailable"),
    el("div", { class: "dc-card__head-spacer" }),
    el("div", { class: "dc-card__head-meta" }, "snapshot · history · gaps · neighborhood"),
  );

  if (!snapshot || !history || !gaps) {
    return el("div", { class: "dc-card" }, head, emptyState("graph unavailable", state.fetchErr || "waiting for /api/graph"));
  }

  const body = el("div", { class: "dc-card__body dc-card__body--padded" });
  const counts = snapshot.counts || {};
  const summary = el("div", { class: "dc-graph-summary" },
    metric("project envelopes", counts.project_register || 0),
    metric("doc nodes", counts.doc_nodes || 0),
    metric("code nodes", counts.code_nodes || 0),
    metric("bridge edges", counts.bridge_edges || 0),
    metric("replay events", metrics?.history_event_count || 0),
    metric("sources seen", metrics?.history_source_count || 0),
  );
  body.appendChild(summary);

  const gapsBlock = el("div", { class: "dc-graph-panel" },
    el("div", { class: "dc-graph-panel__title" }, "Coverage gaps"),
    el("div", { class: "dc-graph-gap-grid" },
      metric("unbridged docs", gaps.counts?.unbridged_doc_nodes || 0),
      metric("unbridged code", gaps.counts?.unbridged_code_nodes || 0),
    ),
  );

  const selectableNodes = [];
  for (const event of [...(gaps.unbridged_doc_nodes || []), ...(gaps.unbridged_code_nodes || [])]) {
    const nodeId = event && event.context ? event.context.node_id : null;
    if (nodeId) selectableNodes.push({ nodeId, label: event.content || nodeId, type: event.type || "node" });
  }
  if (selectableNodes.length > 0) {
    const chips = el("div", { class: "dc-graph-selectors" });
    for (const node of selectableNodes.slice(0, 8)) {
      const selected = state.selectedGraphNodeId === node.nodeId || (!state.selectedGraphNodeId && graph.seed_node_id === node.nodeId);
      const btn = el("button", {
        class: `dc-graph-chip${selected ? " dc-graph-chip--selected" : ""}`,
        onClick: () => selectGraphNode(node.nodeId),
      }, `${node.type} · ${node.nodeId}`);
      chips.appendChild(btn);
    }
    gapsBlock.appendChild(chips);
  }
  body.appendChild(gapsBlock);

  const historyBlock = el("div", { class: "dc-graph-panel" },
    el("div", { class: "dc-graph-panel__title" }, "Replay feed"),
  );
  const historyControls = el("div", { class: "dc-graph-controls" },
    el("span", { class: "dc-graph-controls__label" }, "history"),
  );
  for (const limit of GRAPH_HISTORY_PRESETS) {
    historyControls.appendChild(el("button", {
      class: `dc-graph-chip${state.graphHistoryLimit === limit ? " dc-graph-chip--selected" : ""}`,
      onClick: () => setGraphHistoryLimit(limit),
    }, `${limit}`));
  }
  for (const preset of GRAPH_TIME_WINDOW_PRESETS) {
    const selected = state.graphHistoryWindowSeconds === preset.seconds;
    historyControls.appendChild(el("button", {
      class: `dc-graph-chip${selected ? " dc-graph-chip--selected" : ""}`,
      onClick: () => setGraphHistoryWindow(preset.seconds),
    }, preset.label));
  }
  historyControls.appendChild(el("button", {
    class: `dc-graph-chip${state.graphReplayPaused ? " dc-graph-chip--selected" : ""}`,
    onClick: () => toggleGraphReplayPause(),
  }, state.graphReplayPaused ? "paused" : "playing"));
  for (const speed of GRAPH_REPLAY_SPEED_PRESETS) {
    historyControls.appendChild(el("button", {
      class: `dc-graph-chip${state.graphReplaySpeed === speed ? " dc-graph-chip--selected" : ""}`,
      onClick: () => setGraphReplaySpeed(speed),
    }, `${speed}×`));
  }
  historyControls.appendChild(el("button", {
    class: "dc-graph-chip",
    onClick: () => stepGraphReplay(-1),
  }, "step -"));
  historyControls.appendChild(el("button", {
    class: "dc-graph-chip",
    onClick: () => stepGraphReplay(1),
  }, "step +"));
  historyBlock.appendChild(historyControls);

  const filterControls = el("div", { class: "dc-graph-controls" },
    el("span", { class: "dc-graph-controls__label" }, "filter"),
  );
  for (const type of GRAPH_TYPE_FILTERS) {
    filterControls.appendChild(el("button", {
      class: `dc-graph-chip${state.graphHistoryType === type ? " dc-graph-chip--selected" : ""}`,
      onClick: () => setGraphHistoryType(type),
    }, type));
  }
  for (const source of graphSourceFilters(history)) {
    filterControls.appendChild(el("button", {
      class: `dc-graph-chip${state.graphHistorySource === source ? " dc-graph-chip--selected" : ""}`,
      onClick: () => setGraphHistorySource(source),
    }, source));
  }
  historyBlock.appendChild(filterControls);

  const historyList = el("div", { class: "dc-graph-feed" });
  const historyEvents = currentReplayEvents(Array.isArray(history.events) ? history.events.slice(0, state.graphHistoryLimit) : []);
  historyBlock.appendChild(el("div", { class: "dc-graph-note" },
    `live ${state.graphLiveConnected ? "connected" : "disconnected"}`
    + ` · replay ${state.graphReplaySpeed}×`
    + `${state.graphLiveQueue.length > 0 ? ` · queued ${state.graphLiveQueue.length}` : ""}`
    + `${state.graphLiveLastEventAt ? ` · last ${fmtTime(state.graphLiveLastEventAt)}` : ""}`
    + `${state.graphLiveError ? ` · ${state.graphLiveError}` : ""}`,
  ));
  if (history.has_more) {
    historyBlock.appendChild(el("div", { class: "dc-graph-note" }, `history truncated at ${history.events?.length || 0} loaded events · next offset ${history.next_offset ?? "—"}`));
  }
  if (historyEvents.length === 0) {
    historyList.appendChild(emptyState("no graph history", "no replay events available"));
  } else {
    for (const event of historyEvents) {
      const nodeId = event && event.context ? event.context.node_id : null;
      historyList.appendChild(el("div", { class: "dc-graph-feed__row" },
        el("span", { class: "dc-graph-feed__type" }, event.type || "event"),
        el("span", { class: "dc-graph-feed__content" }, event.content || "—"),
        el("span", { class: "dc-graph-feed__time" }, fmtTime(event.timestamp)),
        nodeId ? el("button", {
          class: "dc-cmd__copy",
          onClick: () => selectGraphNode(nodeId),
          title: "inspect neighborhood",
        }, "inspect") : null,
      ));
    }
  }
  historyBlock.appendChild(historyList);
  body.appendChild(historyBlock);

  const neighborhoodBlock = el("div", { class: "dc-graph-panel" },
    el("div", { class: "dc-graph-panel__title" }, "Neighborhood"),
  );
  const neighborhoodControls = el("div", { class: "dc-graph-controls" },
    el("span", { class: "dc-graph-controls__label" }, "neighbors"),
  );
  for (const limit of GRAPH_NEIGHBORHOOD_PRESETS) {
    neighborhoodControls.appendChild(el("button", {
      class: `dc-graph-chip${state.graphNeighborhoodLimit === limit ? " dc-graph-chip--selected" : ""}`,
      onClick: () => setGraphNeighborhoodLimit(limit),
    }, `${limit}`));
  }
  neighborhoodBlock.appendChild(neighborhoodControls);

  if (!neighborhood || !neighborhood.center) {
    neighborhoodBlock.appendChild(emptyState("no neighborhood seed", "select a node from gaps or history"));
  } else {
    neighborhoodBlock.appendChild(el("div", { class: "dc-graph-neighborhood" },
      el("div", { class: "dc-graph-neighborhood__center" },
        el("div", { class: "dc-graph-neighborhood__label" }, "center"),
        el("code", null, neighborhood.node_id || "—"),
      ),
      el("div", { class: "dc-graph-gap-grid" },
        metric("adjacent edges", neighborhood.counts?.adjacent_edges || 0),
        metric("neighbor nodes", neighborhood.counts?.neighbor_nodes || 0),
      ),
    ));

    neighborhoodBlock.appendChild(renderNeighborhoodVisualization(neighborhood));

    const neighborList = el("div", { class: "dc-graph-feed" });
    for (const event of neighborhood.neighbor_nodes || []) {
      const nodeId = event && event.context ? event.context.node_id : null;
      neighborList.appendChild(el("div", { class: "dc-graph-feed__row" },
        el("span", { class: "dc-graph-feed__type" }, event.type || "node"),
        el("span", { class: "dc-graph-feed__content" }, nodeId || event.content || "—"),
        el("span", { class: "dc-graph-feed__time" }, fmtTime(event.timestamp)),
        nodeId ? el("button", {
          class: "dc-cmd__copy",
          onClick: () => selectGraphNode(nodeId),
          title: "inspect neighbor",
        }, "inspect") : null,
      ));
    }
    neighborhoodBlock.appendChild(neighborList);
  }
  body.appendChild(neighborhoodBlock);

  return el("div", { class: "dc-card" }, head, body);
}

function metric(label, value) {
  return el("div", { class: "dc-graph-metric" },
    el("div", { class: "dc-graph-metric__value" }, String(value)),
    el("div", { class: "dc-graph-metric__label" }, label),
  );
}

function renderLedgersCard(ledgers) {
  const head = el("div", { class: "dc-card__head" },
    el("div", { class: "dc-card__title" }, "Ledgers"),
    el("div", { class: "dc-card__count" },
      el("b", null, String(ledgers.totalCount)), " total · ",
      el("b", null, String(ledgers.openCount)), " with open items"),
    el("div", { class: "dc-card__head-spacer" }),
    el("div", { class: "dc-card__head-meta" }, "get_planning_ledgers"),
  );

  if (ledgers.totalCount === 0) {
    return el("div", { class: "dc-card" }, head, emptyState("no ledgers", "create one with planning tools"));
  }

  const body = el("div", { class: "dc-card__body" });
  for (const l of ledgers.ledgers) {
    const row = el("div", { class: "dc-row dc-row--ledger" },
      el("div", null, el("div", { class: "dc-row__id" }, l.ledger_id)),
      el("span", { class: `dc-ledger-status${l.status === "archived" ? " dc-ledger-status--archived" : ""}` }, l.status || "—"),
      el("span", { class: "dc-ledger-meter", title: `${l.openItemCount} open / ${l.itemCount} total` },
        el("span", { class: "dc-ledger-meter__bar" },
          el("span", {
            class: `dc-ledger-meter__fill${l.openItemCount > 0 ? " dc-ledger-meter__fill--has-open" : ""}`,
            style: { width: `${l.itemCount ? (l.openItemCount / l.itemCount) * 100 : 0}%` },
          }),
        ),
        el("span", null, el("b", { style: { color: l.openItemCount > 0 ? "#b45309" : "var(--mb-fg-meta)" } }, String(l.openItemCount)), " open"),
      ),
      el("span", { class: "dc-row__sub" }, `${l.itemCount} items`),
    );
    body.appendChild(row);
  }
  return el("div", { class: "dc-card" }, head, body);
}

function emptyState(line, hint) {
  return el("div", { class: "dc-empty" },
    el("div", { class: "dc-empty__line" }, line),
    hint && el("div", { class: "dc-empty__hint" }, hint),
  );
}

function renderReadOnlyStrip() {
  return el("div", { class: "dc-readonly" },
    el("b", null, "READ-ONLY"),
    el("span", { class: "dc-readonly__rule" }),
    el("span", null, "no buttons emit events · no proxied writes · auth scope: read-only token"),
    el("span", { class: "dc-readonly__rule" }),
    el("span", null, "act in Claude Desktop or the CLI"),
  );
}

function renderKeyboardHint() {
  return el("div", { class: "dc-keys" },
    el("span", null, el("kbd", null, "r"), " refresh now"),
    el("span", null, el("kbd", null, "Space"), " pause / resume"),
    el("span", null, el("kbd", null, "Esc"), " collapse reasons"),
  );
}

function renderDataFootnote(project) {
  return el("div", { class: "dc-foot" },
    el("span", null, "sources:"),
    el("code", null, project ? `datacore status --project ${project} --json` : "datacore status --project <project> --json"),
    el("span", null, "↪ fallback:"),
    el("code", null, "front_door_briefing"),
    el("code", null, "get_workers"),
    el("code", null, "get_task_team_state"),
    el("code", null, "get_planning_ledgers"),
  );
}

function render() {
  const root = document.getElementById("root");
  if (!root) return;
  clear(root);

  const shell = el("div", { class: "dc-shell" });
  shell.appendChild(renderTopbar(state.project));

  const health = computeHealth(state.report, state.fetchFailed);
  shell.appendChild(renderHero(state.report, health));
  shell.appendChild(renderRefreshBar());

  const banner = renderRefreshBanner();
  if (banner) shell.appendChild(banner);

  if (state.report?.implementationPipeline) {
    shell.appendChild(renderImplementationPipelineCard(state.report.implementationPipeline));
  }

  const grid = el("div", { class: "dc-grid" });
  if (state.report) {
    const left = el("div", { style: { display: "flex", flexDirection: "column", gap: "14px", minWidth: "0" } });
    left.appendChild(renderWorkersCard(state.report.workers));
    left.appendChild(renderTasksCard(state.report.tasks, state.report.workers.workers));
    const right = el("div", { style: { display: "flex", flexDirection: "column", gap: "14px", minWidth: "0" } });
    right.appendChild(renderBridgeCard(state.report.bridge));
    right.appendChild(renderLedgersCard(state.report.ledgers));
    right.appendChild(renderGraphCard(state.graph));
    grid.appendChild(left);
    grid.appendChild(right);
  } else {
    grid.appendChild(emptyState("loading…", "fetching from /api/status"));
  }
  shell.appendChild(grid);

  shell.appendChild(renderReadOnlyStrip());
  shell.appendChild(renderKeyboardHint());
  shell.appendChild(renderDataFootnote(state.project));

  root.appendChild(shell);
}

// ─── Wiring ──────────────────────────────────────────────────────────────

function installKeyboardShortcuts() {
  window.addEventListener("keydown", (e) => {
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (e.key === "r") {
      refreshNow();
    } else if (e.code === "Space") {
      if (tag === "BUTTON") return;
      e.preventDefault();
      togglePause();
    } else if (e.key === "Escape") {
      state.reasonsExpanded = false;
      render();
    }
  });
}

function installRelativeAgeTick() {
  // Re-render every second so "X ago" stays fresh between fetches.
  setInterval(() => {
    if (state.report) render();
  }, RELATIVE_AGE_TICK_MS);
}

function init() {
  render();
  startPolling();
  refreshNow();
  installKeyboardShortcuts();
  installRelativeAgeTick();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
/*
Please paste the current full contents of this file so I can provide exact, minimal SEARCH/REPLACE edits.
*/
