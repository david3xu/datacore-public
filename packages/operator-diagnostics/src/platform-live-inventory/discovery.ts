import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";
import { spawnCapturedCommand } from "../process.ts";
import type { ComponentName } from "./types";

const containerPorts: Partial<Record<ComponentName, readonly [string, string]>> = {
  runtime: ["runtime", "DATACORE_HTTP_PORT"],
  coordinator: ["coordinator", "DATACORE_HTTP_PORT"],
  gateway: ["gateway", "DATACORE_HTTP_PORT"],
  provider: ["provider", "PROVIDER_STUB_PORT"],
};

function run(command: readonly string[], timeoutMs = 3000): { code: number; stdout: string } {
  const completed = spawnCapturedCommand(command, { timeoutMs, stdin: "ignore", stderr: "ignore" });
  if (completed.error) return { code: 1, stdout: "" };
  return { code: completed.status ?? 1, stdout: completed.stdout ?? "" };
}

function containerEnv(containerName: string): Record<string, string> {
  const output = run(["docker", "inspect", containerName, "--format", "{{json .Config.Env}}"]);
  if (output.code !== 0) return {};
  try {
    const entries: unknown = JSON.parse(output.stdout);
    if (!Array.isArray(entries)) return {};
    const values: Record<string, string> = {};
    for (const entry of entries) {
      const [key, ...rest] = String(entry).split("=");
      if (key && rest.length) values[key] = rest.join("=");
    }
    return values;
  } catch {
    return {};
  }
}

export function discoverComposeUrl(component: ComponentName, composeProject: string): string | undefined {
  const service = containerPorts[component];
  if (!service) return undefined;
  const [serviceName, portEnvKey] = service;
  const containerName = `${composeProject}-${serviceName}-1`;
  const env = containerEnv(containerName);
  const rawPort = env[portEnvKey]?.trim();
  if (!rawPort) return undefined;
  const containerPort = `${rawPort}/tcp`;
  const output = run(["docker", "port", containerName, containerPort]);
  if (output.code !== 0) return undefined;
  for (const line of output.stdout.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const separatorIndex = line.lastIndexOf(":");
    if (separatorIndex < 0) continue;
    let host = line.slice(0, separatorIndex);
    const port = line.slice(separatorIndex + 1);
    if (!/^\d+$/.test(port)) continue;
    if (host === "0.0.0.0" || host === "::" || host === "" || host.startsWith("[")) host = LOCAL_LOOPBACK_HOST;
    return `http://${host}:${port}`;
  }
  return undefined;
}

export function discoverHostBridgeUrls(): string[] {
  const output = run(["lsof", "-nP", "-iTCP", "-sTCP:LISTEN"]);
  if (output.code !== 0) return [];
  const urls: string[] = [];
  const commandByPid = new Map<string, string>();
  for (const line of output.stdout.split(/\r?\n/).slice(1)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 9) continue;
    const pid = parts[1];
    const endpoint = parts.at(-1) === "(LISTEN)" ? parts.at(-2) ?? "" : parts.at(-1) ?? "";
    const separatorIndex = endpoint.lastIndexOf(":");
    const port = separatorIndex >= 0 ? endpoint.slice(separatorIndex + 1) : "";
    if (!/^\d+$/.test(port)) continue;

    let command = commandByPid.get(pid);
    if (command === undefined) {
      command = run(["ps", "-p", pid, "-o", "command="], 1000).stdout;
      commandByPid.set(pid, command);
    }
    const isBridge = command.includes("host-worker-bridge")
      || command.includes("deploy/host-worker-bridge/src/bridge.ts");
    if (isBridge) {
      urls.push(`http://${LOCAL_LOOPBACK_HOST}:${port}`);
    }
  }
  return urls.sort();
}

export function dockerSnapshot(): Record<string, string>[] {
  const output = run(["docker", "ps", "--format", "{{.Names}}\t{{.Status}}\t{{.Ports}}"]);
  if (output.code !== 0) return [];
  const rows: Record<string, string>[] = [];
  for (const line of output.stdout.split(/\r?\n/)) {
    const [name, status, ports = ""] = line.split("\t");
    if (name && ["datacore", "runtime", "coordinator", "gateway", "provider"].some((token) => name.includes(token))) rows.push({ name, status, ports });
  }
  return rows;
}
