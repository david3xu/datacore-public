// Smoke test harness — committed counterpart of /tmp/t7-verify/fault-upstream.ts
// from the cost-and-lifecycle arc (T7 live verification).
//
// A standalone Bun HTTP server that returns FAULT_STATUS for the first
// FAULT_COUNT calls, then synthetic Anthropic-shaped success. Used to
// drive the cost middleware's 5xx retry path during live verification.
//
// Env contract (all required, no defaults):
//   FAULT_PORT          port to listen on (e.g. 44199)
//   FAULT_STATUS        HTTP status to return on faulted calls (e.g. 503)
//   FAULT_COUNT         number of calls to fault before succeeding
//
// Invocation (from a fault scenario in run.ts):
//   FAULT_PORT=44199 FAULT_STATUS=503 FAULT_COUNT=1 bun fault-upstream.ts
//
// Then point the cost middleware's DATACORE_LITELLM_UPSTREAM_URL at
// http://127.0.0.1:44199/v1/messages and observe retry behavior in
// the JSONL.

const PORT = Number(process.env.FAULT_PORT ?? "");
const FAULT_STATUS = Number(process.env.FAULT_STATUS ?? "");
const FAULT_COUNT = Number(process.env.FAULT_COUNT ?? "");
if (!PORT || !FAULT_STATUS || !FAULT_COUNT) {
  throw new Error("FAULT_PORT, FAULT_STATUS, FAULT_COUNT all required (no defaults — SSOT rule)");
}

let callCount = 0;

Bun.serve({
  port: PORT,
  async fetch(req) {
    callCount += 1;
    const url = new URL(req.url);
    console.log(`[fault] call=${callCount} ${req.method} ${url.pathname}`);
    if (callCount <= FAULT_COUNT) {
      return new Response(JSON.stringify({ error: { message: `synthetic ${FAULT_STATUS}` } }), {
        status: FAULT_STATUS,
        headers: { "content-type": "application/json", "x-fault-count": String(callCount) },
      });
    }
    return new Response(JSON.stringify({
      id: `msg_synthetic_${callCount}`,
      type: "message",
      role: "assistant",
      content: [{ type: "text", text: "synthetic success after faults" }],
      model: "synthetic-test-model",
      stop_reason: "end_turn",
      usage: { input_tokens: 10, output_tokens: 5 },
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  },
});

console.log(`[fault] listening on :${PORT}, faulting first ${FAULT_COUNT} calls with status ${FAULT_STATUS}`);
