#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { join } from "node:path";

import { parseShellEnvFile } from "@datacore/workspace-tooling/env-file";

import { componentLogFile } from "./component-log-paths";

export interface TailComponentLog {
  readonly component: string;
  readonly path: string;
}

export function resolveTailComponentLogs(datacoreHome: string): TailComponentLog[] {
  const candidates: TailComponentLog[] = [
    { component: "host-worker-bridge", path: componentLogFile(datacoreHome, "host-worker-bridge", "host-worker-bridge.log") },
    { component: "cost-middleware", path: componentLogFile(datacoreHome, "cost-middleware", "cost-middleware.log") },
  ];
  return candidates.filter((entry) => existsSync(entry.path));
}

export function formatTailCommand(logs: readonly TailComponentLog[]): string {
  if (logs.length === 0) {
    return "";
  }
  const parts = logs.map(
    (entry) =>
      `tail -F ${JSON.stringify(entry.path)} | sed 's/^/${entry.component.replace(/'/g, `'\"'\"'`)} | /'`,
  );
  return `${parts.join(" & ")}; wait`;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  const envPath = join(bundleDir, ".env");
  if (!existsSync(envPath)) {
    console.error(`Missing ${envPath}. Run ./install-datacore-local.sh first.`);
    return 1;
  }
  const datacoreHome = parseShellEnvFile(envPath).DATACORE_HOME?.trim();
  if (!datacoreHome) {
    console.error("Missing DATACORE_HOME in bundle .env.");
    return 1;
  }

  const logs = resolveTailComponentLogs(datacoreHome);
  if (logs.length === 0) {
    console.error(`No component logs found under ${join(datacoreHome, "logs")}. Start sidecars first.`);
    return 1;
  }

  if (argv.length > 0) {
    console.error("Usage: tail-datacore-local.ts");
    return 2;
  }

  const command = formatTailCommand(logs);
  const child = Bun.spawn(["/bin/bash", "-lc", command], { stdio: ["inherit", "inherit", "inherit"] });
  await child.exited;
  return child.exitCode ?? 1;
}

if (import.meta.main) process.exit(await main());
