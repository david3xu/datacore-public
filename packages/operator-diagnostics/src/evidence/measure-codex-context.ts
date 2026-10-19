#!/usr/bin/env bun
/**
 * Measure where codex worker context tokens go, by parsing codex rollout files.
 *
 * Usage:
 *   bash scripts/measure-codex-context.sh --sessions-dir ~/.codex/sessions/2026/05/27
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { expandHomePath } from "@datacore/workspace-tooling/paths";
import { arrayOrEmpty, jsonObjectOrEmpty } from "../json.ts";

const CHARS_PER_TOKEN = 4;
const BRIDGE_PROMPT_RE = /PROJECT:.*\nASSIGNED_TO:/s;

function estimateTokens(byteCount: number): number {
  return Math.floor(byteCount / CHARS_PER_TOKEN);
}

function addTo(map: Map<string, number>, key: string, amount: number): void {
  map.set(key, (map.get(key) ?? 0) + amount);
}

function categorizeUserText(text: string): string {
  if (!text) return "empty";
  if (BRIDGE_PROMPT_RE.test(text)) return "bridge_prompt";
  if (text.includes("AGENTS.md instructions")) return "agents_md";
  if (text.includes("<environment_context>")) return "env_context";
  return "other_user_text";
}

function categorizeDeveloperText(text: string): string {
  if (!text) return "empty";
  if (text.includes("<skills_instructions>")) return "bootstrap_skills";
  if (text.includes("<plugins_instructions>")) return "bootstrap_plugins";
  if (text.includes("## Memory\n\nYou have access to a memory folder")) return "bootstrap_memory";
  if (text.startsWith("<permissions instructions>")) return "bootstrap_permissions";
  return "developer_other";
}

function measureDir(sessionsDir: string): {
  totals: Map<string, number>;
  toolOutputByName: Map<string, number>;
  toolCallCountByName: Map<string, number>;
  fileCount: number;
} {
  const totals = new Map<string, number>();
  const callNameById = new Map<string, string>();
  const toolOutputByName = new Map<string, number>();
  const toolCallCountByName = new Map<string, number>();
  let fileCount = 0;

  const add = (key: string, size: number): void => addTo(totals, key, size);
  const addReasoningText = (value: unknown): void => {
    for (const item of arrayOrEmpty(value)) {
      if (isJsonObject(item) && typeof item.text === "string") add("reasoning", item.text.length);
    }
  };

  const rolloutFiles = readdirSync(sessionsDir)
    .filter((name) => name.startsWith("rollout-") && name.endsWith(".jsonl"))
    .sort()
    .map((name) => join(sessionsDir, name));

  for (const path of rolloutFiles) {
    fileCount += 1;
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    const pendingToolOutputs: Array<{ readonly callId?: string; readonly size: number }> = [];

    for (const line of lines) {
      const obj: unknown = JSON.parse(line);
      if (!isJsonObject(obj)) continue;
      const t = obj.type;
      if (t === "session_meta") {
        add("session_meta_envelope", line.length);
      } else if (t === "event_msg") {
        add("_event_msg_noncontext", line.length);
      } else if (t === "turn_context") {
        add("turn_context", line.length);
      } else if (t === "response_item") {
        const p = jsonObjectOrEmpty(obj.payload);
        const inner = p.type;
        if (inner === "function_call") {
          const callId = p.call_id;
          if (typeof callId === "string") {
            callNameById.set(callId, typeof p.name === "string" ? p.name : "<unknown>");
          }
          add("function_call_args", typeof p.arguments === "string" ? p.arguments.length : 0);
          add("function_call_args", typeof p.name === "string" ? p.name.length : 0);
        } else if (inner === "function_call_output") {
          const callId = typeof p.call_id === "string" ? p.call_id : undefined;
          const output = p.output;
          const size = typeof output === "string" ? output.length : JSON.stringify(output ?? "").length;
          add("function_call_output", size);
          pendingToolOutputs.push({ ...(callId !== undefined ? { callId } : {}), size });
        } else if (inner === "message") {
          const role = p.role;
          const content = arrayOrEmpty(p.content);
          for (const block of content) {
            if (!isJsonObject(block)) continue;
            const text = typeof block.text === "string" ? block.text : "";
            const size = text.length;
            if (role === "developer") add(`developer_${categorizeDeveloperText(text)}`, size);
            else if (role === "user") add(`user_${categorizeUserText(text)}`, size);
            else if (role === "assistant") add("assistant_message", size);
            else add(`role_${String(role)}`, size);
          }
        } else if (inner === "reasoning") {
          if (typeof p.encrypted_content === "string") add("reasoning", p.encrypted_content.length);
          addReasoningText(p.summary);
          addReasoningText(p.content);
        } else if (inner === "custom_tool_call") {
          add("custom_tool_call", typeof p.input === "string" ? p.input.length : 0);
        } else if (inner === "custom_tool_call_output") {
          add("custom_tool_call_output", typeof p.output === "string" ? p.output.length : 0);
        }
      }
    }

    // Resolve after the file scan so outputs that precede their call still
    // use the final call-name mapping for this rollout, as in the old prepass.
    for (const output of pendingToolOutputs) {
      const name = output.callId !== undefined
        ? (callNameById.get(output.callId) ?? "<unmatched>")
        : "<unmatched>";
      addTo(toolOutputByName, name, output.size);
      addTo(toolCallCountByName, name, 1);
    }
  }

  return { totals, toolOutputByName, toolCallCountByName, fileCount };
}

function printReport(
  totals: Map<string, number>,
  tools: Map<string, number>,
  toolCounts: Map<string, number>,
  fileCount: number,
): void {
  const contextTotal = [...totals.entries()]
    .filter(([k]) => !k.startsWith("_"))
    .reduce((sum, [, v]) => sum + v, 0);

  console.log(`Sessions analyzed: ${fileCount}`);
  console.log(
    `Total context-bearing bytes: ${contextTotal.toLocaleString()} ≈ ${estimateTokens(contextTotal).toLocaleString()} tokens\n`,
  );

  console.log("Context breakdown by category:");
  console.log(`${"Category".padEnd(46)}  ${"tokens".padStart(10)}  ${"%".padStart(5)}`);
  console.log("-".repeat(70));
  for (const [k, v] of [...totals.entries()].sort((a, b) => b[1] - a[1])) {
    if (k.startsWith("_")) continue;
    const pct = (v / contextTotal) * 100;
    console.log(`${k.padEnd(46)}  ${estimateTokens(v).toLocaleString().padStart(10)}  ${pct.toFixed(1).padStart(4)}%`);
  }
  console.log("-".repeat(70));
  console.log(`${"TOTAL".padEnd(46)}  ${estimateTokens(contextTotal).toLocaleString().padStart(10)}  100.0%`);
  console.log();

  const bootKeys = [...totals.keys()].filter(
    (k) => k.includes("bootstrap") || k === "session_meta_envelope" || k === "user_agents_md",
  );
  const bootTotal = bootKeys.reduce((sum, k) => sum + (totals.get(k) ?? 0), 0);
  console.log(
    `Cold-start overhead total: ${estimateTokens(bootTotal).toLocaleString()} tokens across ${fileCount} sessions (~${estimateTokens(bootTotal / Math.max(fileCount, 1)).toLocaleString()} per cold start)`,
  );
  console.log();

  console.log("function_call_output by tool name:");
  console.log(`${"tool".padEnd(35)}  ${"calls".padStart(6)}  ${"tokens".padStart(10)}`);
  for (const [name, bytes] of [...tools.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
    console.log(
      `${name.padEnd(35)}  ${String(toolCounts.get(name) ?? 0).padStart(6)}  ${estimateTokens(bytes).toLocaleString().padStart(10)}`,
    );
  }
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const sessionsDirIndex = argv.indexOf("--sessions-dir");
  const sessionsDirArg = sessionsDirIndex < 0 ? undefined : argv[sessionsDirIndex + 1];
  if (!sessionsDirArg) {
    console.error("Usage: bash scripts/measure-codex-context.sh --sessions-dir <path>");
    return 2;
  }
  const sessionsDir = expandHomePath(sessionsDirArg);
  if (!existsSync(sessionsDir)) {
    console.error(`Not a directory: ${sessionsDir}`);
    return 1;
  }
  const { totals, toolOutputByName, toolCallCountByName, fileCount } = measureDir(sessionsDir);
  printReport(totals, toolOutputByName, toolCallCountByName, fileCount);
  return 0;
}

if (import.meta.main) process.exit(await main());
