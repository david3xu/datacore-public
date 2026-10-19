// Resolve external CLI binaries on the operator host using an explicit
// environment override, caller-provided fallback paths, then login-shell PATH.

import { spawnSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import { expandHomePath } from "../paths.ts";

/** Options for how bare command names are searched. */
export interface ResolveCommandOptions {
  /** Search the selected PATH before falling back to a login shell. Defaults to true. */
  readonly searchEnvironmentPath?: boolean;
  /** Use this PATH value instead of process.env.PATH. */
  readonly environmentPath?: string;
  /** Expand a leading home-directory marker on path candidates. Defaults to true. */
  readonly expandHome?: boolean;
  /** Search a login shell when no path candidate resolves. Defaults to true. */
  readonly loginShellFallback?: boolean;
}

/** Resolve the first executable path candidate or bare command name. */
export function resolveCommandCandidates(
  candidates: readonly string[],
  options: ResolveCommandOptions = {},
): string | undefined {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.includes("/")) {
      const expanded = options.expandHome === false
        ? candidate
        : expandHomePath(candidate);
      if (isExecutable(expanded)) return expanded;
      continue;
    }
    // Bare-name lookup is two-phase:
    //   1. Iterate process.env.PATH directly. This is deterministic,
    //      respects the parent's PATH (important for tests that inject
    //      a fake binary via PATH=<dir>:..., and for any caller that
    //      sets PATH explicitly via env=).
    //   2. Fall back to `sh -lc command -v` so binaries reachable via
    //      shell-profile PATH additions (/etc/paths, ~/.profile,
    //      ~/.bash_profile) still resolve when process.env.PATH is a
    //      restricted subset.
    // ~/.zshrc additions are deliberately NOT in scope — sh -l does
    // not read zshrc. Operators with binaries under user-only PATH
    // additions must set DATACORE_${NAME}_BIN explicitly.
    if (options.searchEnvironmentPath !== false) {
      const pathValue = options.environmentPath ?? process.env.PATH ?? "";
      for (const dir of pathValue.split(delimiter)) {
        if (!dir) continue;
        const resolvedFromPath = join(dir, candidate);
        if (isExecutable(resolvedFromPath)) return resolvedFromPath;
      }
    }
    if (options.loginShellFallback === false) continue;
    const found = spawnSync(
      "/usr/bin/env",
      ["sh", "-lc", `command -v ${shellQuote(candidate)}`],
      { encoding: "utf8" },
    );
    if (found.status === 0) {
      const resolvedPath = (found.stdout ?? "").trim().split(/\r?\n/)[0];
      if (resolvedPath) return resolvedPath;
    }
  }
  return undefined;
}

// ───────────────────────────────────────────────────────────────────
// Low-level helper shared by command discovery and client-config validation.
// ───────────────────────────────────────────────────────────────────

export function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function shellQuote(input: string): string {
  return `'${input.replace(/'/g, `'\\''`)}'`;
}
