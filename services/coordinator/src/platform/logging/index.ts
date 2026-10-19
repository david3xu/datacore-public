import {
  collectLogSecretsFromEnv,
  redactLiteralSecrets,
  redactLogValue,
} from "@datacore/workspace-tooling/secret-redaction";

type LogLevel = "debug" | "info" | "warn" | "error";

function write(level: LogLevel, msg: string, fields?: Record<string, unknown>): void {
  const secrets = collectLogSecretsFromEnv();
  const safeFields = fields === undefined
    ? undefined
    : redactLogValue(fields, secrets);
  const payload = {
    ts: new Date().toISOString(),
    level,
    msg: redactLiteralSecrets(msg, secrets),
    ...(safeFields ?? {}),
  };
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

export const log = {
  debug(msg: string, fields?: Record<string, unknown>): void {
    write("debug", msg, fields);
  },
  info(msg: string, fields?: Record<string, unknown>): void {
    write("info", msg, fields);
  },
  warn(msg: string, fields?: Record<string, unknown>): void {
    write("warn", msg, fields);
  },
  error(msg: string, fields?: Record<string, unknown>): void {
    write("error", msg, fields);
  },
};
