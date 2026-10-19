/**
 * Structured JSON-line logging for Local Edition sidecars.
 *
 * Mirrors the Runtime stderr contract with a required `component` field
 * on every line. Output goes to stderr; when `DATACORE_LOG_FILE` is set,
 * each line is also appended to that path.
 */

import { appendFileSync } from "node:fs";
import { errorMessageOrFallback } from "../error-message.ts";

import {
  collectLogSecretsFromEnv,
  redactLiteralSecrets,
  redactLogValue,
} from "../secret-redaction/index.ts";

type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const LOG_LEVEL_DEFAULT: LogLevel = "info";

function resolveThreshold(): LogLevel {
  const raw = (process.env.DATACORE_LOG_LEVEL ?? LOG_LEVEL_DEFAULT)
    .trim()
    .toLowerCase();
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") {
    return raw;
  }
  process.stderr.write(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "warn",
      msg: "log_level_invalid_falling_back",
      component: "structured-log",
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
        component: "structured-log",
        detail,
        path,
      }) + "\n",
    );
  }
}

export interface ComponentLogger {
  debug: (msg: string, fields?: LogFields) => void;
  info: (msg: string, fields?: LogFields) => void;
  warn: (msg: string, fields?: LogFields) => void;
  error: (msg: string, fields?: LogFields) => void;
}

export function createComponentLogger(component: string): ComponentLogger {
  function emit(level: LogLevel, msg: string, fields?: LogFields): void {
    if (LEVEL_ORDER[level] < thresholdRank) return;
    const secrets = collectLogSecretsFromEnv();
    const safeMsg = redactLiteralSecrets(msg, secrets);
    const safeFields =
      fields === undefined
        ? undefined
        : redactLogValue(fields, secrets);
    const line = {
      ts: new Date().toISOString(),
      level,
      msg: safeMsg,
      component,
      ...(safeFields ?? {}),
    };
    const serialized = JSON.stringify(line);
    process.stderr.write(`${serialized}\n`);
    appendToLogFile(serialized);
  }

  return {
    debug: (msg, fields) => emit("debug", msg, fields),
    info: (msg, fields) => emit("info", msg, fields),
    warn: (msg, fields) => emit("warn", msg, fields),
    error: (msg, fields) => emit("error", msg, fields),
  };
}
