import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { CHECK_DOCS_SCRIPT_PATH, PRODUCT_HEALTH_SCRIPT_PATH } from "../../script-surface";
import { walkFiles } from "../../files.ts";

function scanRoots(): string[] {
  const roots = ["scripts", "deploy"];
  if (existsSync("services")) {
    for (const serviceName of readdirSync("services")) {
      const scriptsDir = join("services", serviceName, "scripts");
      if (existsSync(scriptsDir)) roots.push(scriptsDir);
    }
  }
  return roots.sort();
}

export function findExecutableLocalPaths(home = process.env.HOME ?? ""): string[] {
  const developerTilde = ["~", "Developer"].join("/");
  const forbidden = [home, developerTilde].filter(Boolean);
  const skipPrefixes = [[".git"], ["node_modules"], [".tmp"], ["scripts", "__pycache__"], ["deploy", "compose", "host-worker-bridge"], ["deploy", "compose", "runtime-data"]];
  const policyGuardFiles = new Set([CHECK_DOCS_SCRIPT_PATH, PRODUCT_HEALTH_SCRIPT_PATH]);
  const matches: string[] = [];
  for (const root of scanRoots()) {
    for (const filePath of walkFiles(root, { followSymlinks: false, skipPrefixes })) {
      if (policyGuardFiles.has(filePath) || filePath.endsWith(".pyc")) continue;
      let lines: string[];
      try {
        lines = readFileSync(filePath, "utf8").split(/\r?\n/);
      } catch {
        continue;
      }
      lines.forEach((line, index) => {
        if (forbidden.some((needle) => needle && line.includes(needle))) matches.push(`${relative(".", filePath)}:${index + 1}:${line}`);
      });
    }
  }
  return matches;
}
