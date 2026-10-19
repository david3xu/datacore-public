import { isJsonObject } from "@datacore/runtime-contracts/json";

export function walkJsonValues(
  value: unknown,
  visit: (value: unknown, path: readonly (string | number)[]) => void,
): void {
  const path: (string | number)[] = [];

  function walk(node: unknown): void {
    visit(node, path);
    if (Array.isArray(node)) {
      node.forEach((child, index) => {
        path.push(index);
        walk(child);
        path.pop();
      });
    } else if (isJsonObject(node)) {
      for (const [key, child] of Object.entries(node)) {
        path.push(key);
        walk(child);
        path.pop();
      }
    }
  }

  walk(value);
}
