import { rootDir } from "../shared/paths";
import {
  readFromRoot,
  walkFilesFromRoot,
  walkMarkdownFilesFromRoot,
  walkSourceFilesFromRoot,
} from "./file-scan";
import { sharedSourcePath } from "./shared-source-policy";

export function read(path: string): string {
  return readFromRoot(rootDir, path);
}

export function walkSourceFiles(path: string): string[] {
  return walkSourceFilesFromRoot(rootDir, path, sharedSourcePath);
}

export function walkMarkdownFiles(path: string): string[] {
  return walkMarkdownFilesFromRoot(rootDir, path);
}

export function walkFiles(path: string): string[] {
  return walkFilesFromRoot(rootDir, path);
}
