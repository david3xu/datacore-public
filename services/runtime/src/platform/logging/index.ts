/**
 * Structured logging primitive for the runtime.
 *
 * Every operational log line emitted by `src/` should go through this
 * module. CLI scripts under `scripts/` are exempt — they print to
 * operator terminals, not service logs, and `console.log` is the
 * right tool there.
 *
 * Output is one JSON object per line, written to stderr. JSON keeps
 * the surface contract-shaped (every field documented, no
 * format-string drift), and stderr keeps logs separate from any
 * future stdout protocol the runtime might gain (e.g. piping events
 * to a downstream consumer).
 *
 * Levels: debug < info < warn < error. The threshold comes from
 * `DATACORE_LOG_LEVEL` (default: info). A line below the threshold
 * is silently dropped — no formatting cost.
 *
 * Fields emitted on every line:
 *   ts      ISO-8601 timestamp
 *   level   one of "debug" | "info" | "warn" | "error"
 *   msg     short, stable, lowercase, snake_case event name
 *   <user>  any extra fields the caller passed
 *
 * Caller fields stay flat (no nested objects beyond one level) for
 * grep-friendliness. If a field is potentially large, the caller
 * should truncate before logging.
 */

import { appendFileSync } from "node:fs";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";

import { LOG_LEVEL_DEFAULT } from "../contracts/bounds.js";

type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function resolveThreshold(): LogLevel {
  const raw = (process.env.DATACORE_LOG_LEVEL ?? LOG_LEVEL_DEFAULT)
    .trim()
    .toLowerCase();
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") {
    return raw;
  }
  // Unknown values fall back to the default, surfaced as a one-time
  // warn so an operator knows their env var is misspelled. Falling
  // back silently would hide real misconfiguration.
  process.stderr.write(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "warn",
      msg: "log_level_invalid_falling_back",
      requested: raw,
      fallback: LOG_LEVEL_DEFAULT,
    }) + "\n",
  );
  return LOG_LEVEL_DEFAULT;
}

const threshold = resolveThreshold();
const thresholdRank = LEVEL_ORDER[threshold];
let lastLogFileWriteError: string | null = null;

interface LogFields {
  readonly [key: string]: unknown;
}

function resolveLogFilePath(): string | undefined {
  const raw = process.env.DATACORE_LOG_FILE?.trim();
  return raw ? raw : undefined;
}

function appendToLogFile(line: string): void {
  const path = resolveLogFilePath();
  if (!path) {
    return;
  }

  try {
    appendFileSync(path, `${line}\n`, "utf8");
    lastLogFileWriteError = null;
  } catch (error) {
    const detail = errorMessageOrFallback(error, "unknown file error");
    const signature = `${path}:${detail}`;
    if (signature === lastLogFileWriteError) {
      return;
    }
    lastLogFileWriteError = signature;
    process.stderr.write(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "warn",
        msg: "log_file_write_failed",
        detail,
        path,
      }) + "\n",
    );
  }
}

function emit(level: LogLevel, msg: string, fields?: LogFields): void {
  if (LEVEL_ORDER[level] < thresholdRank) return;
  const line = {
    ts: new Date().toISOString(),
    level,
    msg,
    ...(fields ?? {}),
  };
  const serialized = JSON.stringify(line);
  process.stderr.write(`${serialized}\n`);
  appendToLogFile(serialized);
}

export const log = {
  debug: (msg: string, fields?: LogFields): void => emit("debug", msg, fields),
  info: (msg: string, fields?: LogFields): void => emit("info", msg, fields),
  warn: (msg: string, fields?: LogFields): void => emit("warn", msg, fields),
  error: (msg: string, fields?: LogFields): void => emit("error", msg, fields),
};
