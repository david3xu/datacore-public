import { homedir } from "node:os";
import { join, sep } from "node:path";

export function expandHomePath(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

export function toPosixPath(path: string): string {
  return path.split(sep).join("/");
}
