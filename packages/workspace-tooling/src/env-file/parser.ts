import { existsSync, readFileSync } from "node:fs";

interface EnvLine {
  readonly kind: "raw" | "key";
  readonly value: string;
}

export interface EnvFile {
  readonly values: Record<string, string>;
  readonly order: readonly EnvLine[];
}

/**
 * Pure parser: turn shell-style env file text (KEY=VALUE per line) into a
 * structured EnvFile. Comments (#) and blank lines are preserved as "raw"
 * order entries so the file can be rewritten without losing layout. The
 * key is trimmed; the value (everything after the first `=`) is preserved
 * verbatim. Does no I/O.
 */
export function parseEnvText(text: string): EnvFile {
  const values: Record<string, string> = {};
  const order: EnvLine[] = [];
  for (const line of text.split(/\r?\n/)) {
    const stripped = line.trim();
    if (!stripped || stripped.startsWith("#") || !line.includes("=")) {
      order.push({ kind: "raw", value: line });
      continue;
    }
    const [rawKey, ...rest] = line.split("=");
    const key = rawKey.trim();
    values[key] = rest.join("=");
    order.push({ kind: "key", value: key });
  }
  return { values, order };
}

const SHELL_ENV_LINE_PATTERN = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/u;
const SHELL_ENV_QUOTE_PATTERN = /^(['"])(.*)\1$/u;

/**
 * Parser variant for shell-style env files that may contain `export
 * KEY=value` prefixes and quoted values (`KEY="value"` or `KEY='value'`).
 * Strips the `export` prefix and one matching pair of surrounding
 * quotes. Used by tools that consume operator-authored env files
 * sourced from shell scripts.
 *
 * Does NOT preserve line order — returns only the values map.
 */
export function parseShellEnvText(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = SHELL_ENV_LINE_PATTERN.exec(trimmed);
    if (!match) continue;
    const raw = match[2].trim();
    values[match[1]] = raw.replace(SHELL_ENV_QUOTE_PATTERN, "$2");
  }
  return values;
}

/**
 * Strip one matching pair of surrounding single or double quotes from a
 * value read out of a shell-sourced env file. Bundle .env values that
 * contain shell-significant characters (JSON objects, paths with spaces)
 * must be single-quoted so a shell source (set -a; source .env) preserves
 * them verbatim; programmatic consumers that need the logical value
 * (JSON.parse, or mirroring into a container env) call this to undo that
 * quoting. A bare value is returned unchanged, so this is idempotent and
 * safe to apply unconditionally.
 */
export function stripSurroundingShellQuotes(value: string): string {
  return value.replace(SHELL_ENV_QUOTE_PATTERN, "$2");
}

/**
 * As parseShellEnvText but reads from disk; throws a clear error when
 * the path does not exist. This is the reader CONSUME-ONLY callers
 * should use: values arrive logical (export prefix and shell quoting
 * stripped), matching what a `set -a; source .env` shell consumer
 * would see. The 0.1.64 install crash (start.ts JSON.parsing a raw
 * single-quoted value) came from a consume-only caller using the
 * verbatim round-trip parser below.
 */
export function parseShellEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) {
    throw new Error(`Env file not found: ${path}`);
  }
  return parseShellEnvText(readFileSync(path, "utf8"));
}

/**
 * As parseShellEnvText but reads from disk; returns an empty map when
 * the path does not exist.
 */
export function readShellEnvFileOrEmpty(path: string): Record<string, string> {
  return existsSync(path) ? parseShellEnvText(readFileSync(path, "utf8")) : {};
}

/**
 * VERBATIM round-trip reader: values keep their shell quoting exactly
 * as written, so a parse -> renderEnv rewrite never loses the quoting
 * that shell-sourced consumers (launchd starts) depend on. Use this
 * ONLY on the write/rewrite path (install-config inherit cycle,
 * preflight raw checks). Consume-only callers want parseShellEnvFile /
 * readShellEnvFileOrEmpty instead.
 *
 * Read an env file from disk and return just the key/value map. Throws
 * a clear error if the path does not exist — callers that want
 * lenient semantics (returning an empty map when the file is missing,
 * e.g. on first install) should use readEnvFileWithOrderOrEmpty and read
 * .values from it.
 */
export function parseEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) {
    throw new Error(`Env file not found: ${path}`);
  }
  return parseEnvText(readFileSync(path, "utf8")).values;
}

/**
 * Read an env file from disk preserving original line order so the file
 * can be rewritten with renderEnv without losing comments/blanks/key
 * order. Throws if the path does not exist.
 */
export function parseEnvFileWithOrder(path: string): EnvFile {
  if (!existsSync(path)) {
    throw new Error(`Env file not found: ${path}`);
  }
  return parseEnvText(readFileSync(path, "utf8"));
}

/**
 * As parseEnvFileWithOrder but returns an empty EnvFile when the path
 * does not exist. Used by tools that initialize an env file on first
 * install when no prior file is present.
 */
export function readEnvFileWithOrderOrEmpty(path: string): EnvFile {
  return existsSync(path) ? parseEnvText(readFileSync(path, "utf8")) : { values: {}, order: [] };
}

/**
 * Render an EnvFile back to text. Walks the preserved order first
 * (emitting each "raw" line as-is and each "key" entry as KEY=value),
 * then appends any keys from appendOrder that are present in env.values
 * but were not in the original file's order, and finally any REMAINING
 * values that neither list mentioned.
 *
 * That last pass is the 2026-08-25 fix. Before it, a key present in
 * env.values but absent from both env.order and appendOrder was silently
 * dropped -- and the caller had no way to know. That is a lossy renderer
 * masquerading as a formatter, and it bit exactly where it hurts most:
 * inheritOperatorState copies arbitrary operator keys out of the prior
 * .env into bundle.values, then renders through a fixed appendOrder. Any
 * operator key the bundle template did not already contain vanished on
 * every install and update. DATACORE_RUN_CLI_WORKER_OBSERVABILITY_TEE_DIR
 * disappeared this way, taking the only capture of agent stdout with it.
 *
 * Adding the missing keys to appendOrder would have fixed those three
 * names and left the next one to be discovered the same way. A renderer
 * handed a value should emit it; if a caller wants a key excluded it can
 * remove it from values, where the intent is visible.
 */
export function renderEnv(env: EnvFile, appendOrder: readonly string[]): string {
  const output: string[] = [];
  const seen = new Set<string>();
  for (const item of env.order) {
    if (item.kind === "raw") output.push(item.value);
    else {
      seen.add(item.value);
      output.push(`${item.value}=${env.values[item.value] ?? ""}`);
    }
  }
  for (const key of appendOrder) {
    if (!seen.has(key) && key in env.values) {
      seen.add(key);
      output.push(`${key}=${env.values[key]}`);
    }
  }
  // Insertion order, not sorted: for inheritOperatorState this is the prior
  // file's own key order, so an inherited block keeps the shape an operator
  // wrote it in.
  for (const key of Object.keys(env.values)) {
    if (!seen.has(key)) output.push(`${key}=${env.values[key]}`);
  }
  return `${output.join("\n")}\n`;
}
