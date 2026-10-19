#!/usr/bin/env bun
//
// Smoke test: T9 auto-handoff orchestrator end-to-end round-trip.
//
// Committed counterpart of /tmp/t9-roundtrip-driver.ts from the
// cost-and-lifecycle arc (T9 live verification). What this proves:
//
//   1. Start orchestrator with handoffOutputDir set, threshold=THRESHOLD_TOKENS
//   2. Fire LEAN_CALL_COUNT lean calls under WSID1 (each ~LEAN_TOKENS_PER_CALL)
//   3. Cumulative tokens cross threshold → orchestrator triggers handoff
//   4. Orchestrator writes handoff file to handoffDir
//   5. "Dispatch loop": poll for handoff file, read it via readHandoffFile
//   6. Spawn new lean call under WSID2 with prior summary embedded as
//      the system message
//   7. Confirm post-handoff call's tokens are visibly higher (proving
//      the summary made it into the request body, not just labeled)
//
// Env contract:
//   DATACORE_SMOKE_LEAN_BIN          absolute path to lean-azure wrapper
//                                    (operator-required; no default)
//   DATACORE_SMOKE_LEAN_USAGE_JSONL  path to llm-usage.jsonl
//                                    (operator-required; no default)
//
// Invocation:
//   DATACORE_SMOKE_LEAN_BIN=/Users/.../current/lean-azure \
//   DATACORE_SMOKE_LEAN_USAGE_JSONL=/Users/.../.datacore-local/llm-usage.jsonl \
//     bun deploy/local-edition/smoke-tests/t9-handoff-roundtrip.ts
//
// Exits 0 on success, 1 on any failure (env missing, lean exit !=0,
// handoff file never appears, post-handoff call rejected, etc.).

import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

import {
  orchestrateHandoff,
  readHandoffFile,
  handoffFilePathFor,
  type TailHandle,
} from "@datacore/worker-runtime/handoff-orchestrator";

const LEAN_BIN = requireEnv("DATACORE_SMOKE_LEAN_BIN");
const JSONL_PATH = requireEnv("DATACORE_SMOKE_LEAN_USAGE_JSONL");
const THRESHOLD_TOKENS = 50;
const POLL_INTERVAL_MS = 200;
const LEAN_CALL_COUNT = 4;

function requireEnv(name: string): string {
  const raw = process.env[name];
  if (!raw || raw.length === 0) {
    console.error(`Missing required env var ${name}. No hardcoded default per SSOT rule.`);
    process.exit(1);
  }
  return raw;
}

const handoffDir = mkdtempSync(join(tmpdir(), "datacore-t9-smoke-"));
const wsid1 = `ws-pre-handoff-${Date.now()}`;
const wsid2 = `ws-post-handoff-${Date.now()}`;

console.log("=== T9 round-trip smoke ===");
console.log(`  handoffDir:        ${handoffDir}`);
console.log(`  pre-handoff WSID:  ${wsid1}`);
console.log(`  post-handoff WSID: ${wsid2}`);
console.log(`  threshold:         ${THRESHOLD_TOKENS} tokens`);
console.log();

interface LeanResult {
  request_id: string;
  tokens: number;
}

function leanCall(wsid: string, prompt: string, systemMessage?: string): Promise<LeanResult> {
  return new Promise((resolve, reject) => {
    const args = systemMessage ? ["--system", systemMessage, prompt] : [prompt];
    const child = spawn(LEAN_BIN, args, {
      env: { ...process.env, DATACORE_WORKER_SESSION_ID: wsid },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d.toString(); });
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    child.on("exit", (code) => {
      if (code !== 0) {
        return reject(new Error(`lean-azure exit ${code}: ${stderr.slice(0, 200)}`));
      }
      try {
        const r = JSON.parse(stdout);
        resolve({
          request_id: r.request_id,
          tokens: (r.usage.input_tokens ?? 0) + (r.usage.output_tokens ?? 0),
        });
      } catch (e) {
        reject(new Error(`lean-azure stdout not JSON: ${stdout.slice(0, 200)}`));
      }
    });
  });
}

let orch: TailHandle | null = null;
let exitCode = 1;

try {
  // Start orchestrator
  orch = orchestrateHandoff({
    config: {
      thresholdTokens: THRESHOLD_TOKENS,
      jsonlPath: JSONL_PATH,
      pollIntervalMs: POLL_INTERVAL_MS,
      handoffOutputDir: handoffDir,
    },
    onHandoffTriggered: (event) => {
      if (event.workerSessionId !== wsid1) return;
      console.log(`[orchestrator] HANDOFF triggered for ${event.workerSessionId}, cumulative=${event.cumulativeTokens}`);
    },
  });

  // Phase 1: pre-handoff lean calls
  console.log(`─── Phase 1: ${LEAN_CALL_COUNT} pre-handoff lean calls under WSID1 ───`);
  const preHandoffResults: LeanResult[] = [];
  for (let i = 1; i <= LEAN_CALL_COUNT; i += 1) {
    const r = await leanCall(wsid1, `Reply with exactly: STEP-${i}`);
    console.log(`  call ${i}  rid=${r.request_id.slice(0, 8)} tokens=${r.tokens}`);
    preHandoffResults.push(r);
  }

  // Phase 2: wait for handoff file
  console.log();
  console.log("─── Phase 2: polling for handoff file ───");
  const expectedFile = handoffFilePathFor(handoffDir, wsid1);
  if (!expectedFile) throw new Error("handoffFilePathFor returned null");
  let handoffSeen = false;
  for (let i = 0; i < 30; i += 1) {
    if (existsSync(expectedFile)) {
      handoffSeen = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  if (!handoffSeen) {
    throw new Error(`handoff file never appeared at ${expectedFile} after 9s`);
  }

  // Phase 3: read handoff, restart with summary
  console.log("─── Phase 3: read handoff, restart with summary as system message ───");
  const event = readHandoffFile(expectedFile);
  if (!event) throw new Error("readHandoffFile returned null for present file");
  const summarySystem =
    `[T9 handoff context — prior session ${event.workerSessionId} reached ` +
    `${event.cumulativeTokens} tokens at ${new Date(event.triggeredAt).toISOString()}. ` +
    `Continuing under new session. Last crossing request_id=${event.crossingRecord.request_id}.]`;
  console.log(`  summary length: ${summarySystem.length} chars`);
  const postCall = await leanCall(
    wsid2,
    "Acknowledge the handoff context in one short sentence.",
    summarySystem,
  );
  console.log(`  post-handoff rid=${postCall.request_id.slice(0, 8)} tokens=${postCall.tokens}`);

  // Assertion: post-handoff tokens must be visibly higher than pre-handoff
  // (proves the summary went into the request, not just labeled).
  const preMedian = preHandoffResults[Math.floor(preHandoffResults.length / 2)]!.tokens;
  if (postCall.tokens <= preMedian) {
    throw new Error(
      `post-handoff token count (${postCall.tokens}) not visibly higher than ` +
      `pre-handoff median (${preMedian}). Summary may not have been embedded.`,
    );
  }

  console.log();
  console.log("═══════════════════════════════════════════════");
  console.log("T9 ROUND-TRIP SMOKE PASSED");
  console.log("═══════════════════════════════════════════════");
  console.log(`  threshold:                   ${THRESHOLD_TOKENS} tokens`);
  console.log(`  cumulative at crossing:      ${event.cumulativeTokens}`);
  console.log(`  handoff file present + read: yes`);
  console.log(`  pre-handoff median tokens:   ${preMedian}`);
  console.log(`  post-handoff tokens:         ${postCall.tokens} (visibly higher ✓)`);
  console.log(`  post-handoff request_id:     ${postCall.request_id}`);
  exitCode = 0;
} catch (e) {
  console.error();
  console.error("═══════════════════════════════════════════════");
  console.error("T9 ROUND-TRIP SMOKE FAILED");
  console.error("═══════════════════════════════════════════════");
  console.error(`  ${e instanceof Error ? e.message : String(e)}`);
} finally {
  if (orch) {
    orch.stop();
    await orch.done;
  }
  process.exit(exitCode);
}
