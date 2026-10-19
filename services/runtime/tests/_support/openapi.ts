import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const OPENAPI_PATH = join(REPO_ROOT, "contracts/http/openapi.yaml");
const PATH_KEY_PATTERN = /^ {2}(\/[-A-Za-z0-9_{}./]+):\s*$/;
const METHOD_KEY_PATTERN = /^ {4}(get|post|patch|put|delete):\s*$/i;

function readOpenApiText(): string {
  return readFileSync(OPENAPI_PATH, "utf8");
}

export function openApiRoutes(): Set<string> {
  const routes = new Set<string>();

  for (const line of readOpenApiText().split("\n")) {
    const match = PATH_KEY_PATTERN.exec(line);
    if (match) {
      routes.add(match[1]);
    }
  }

  return routes;
}

export function openApiOperations(): Set<string> {
  const operations = new Set<string>();
  let currentPath: string | undefined;

  for (const line of readOpenApiText().split("\n")) {
    const pathMatch = PATH_KEY_PATTERN.exec(line);
    if (pathMatch) {
      currentPath = pathMatch[1];
      continue;
    }

    const methodMatch = METHOD_KEY_PATTERN.exec(line);
    if (methodMatch && currentPath) {
      operations.add(`${methodMatch[1].toUpperCase()} ${currentPath}`);
    }
  }

  return operations;
}
