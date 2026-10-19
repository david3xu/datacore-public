import type { JsonObject } from "../json.ts";
import { runQuietCommand } from "../process.ts";

export function collectGitMetadata(path: string): JsonObject {
  const top = runQuietCommand(["git", "rev-parse", "--show-toplevel"], path);
  if (!top) return { path, exists: true, is_git_repo: false };
  const head = runQuietCommand(["git", "rev-parse", "HEAD"], path);
  const headShort = runQuietCommand(["git", "rev-parse", "--short", "HEAD"], path);
  const branch = runQuietCommand(["git", "branch", "--show-current"], path);
  const status = runQuietCommand(["git", "status", "--short"], path) ?? "";
  return {
    path,
    exists: true,
    is_git_repo: true,
    git_top_level: top,
    head,
    head_short: headShort,
    branch,
    dirty: Boolean(status),
    status_short: status,
  };
}
