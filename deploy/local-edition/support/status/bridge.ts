import { arrayOrEmpty } from "@datacore/workspace-tooling/json";
import { spawnSync } from 'node:child_process';
import {
  MCP_BRIDGE_PROCESS_NEEDLES,
  SECTION_LABEL_BRIDGE,
  SECTION_LABEL_LEDGERS,
  type BridgeProcess,
  type BridgeSection,
  type ContainerInfo,
  type LedgerRow,
  type LedgerSection,
} from './contracts';

export function bridgeStaleSkewSeconds(
  bridgeStartedAtMs: number,
  runtimeStartedAtMs: number | null,
): number {
  if (runtimeStartedAtMs === null) return 0;
  if (runtimeStartedAtMs <= bridgeStartedAtMs) return 0;
  return Math.round((runtimeStartedAtMs - bridgeStartedAtMs) / 1000);
}

export function readRuntimeContainerInfo(runtimeContainer: string): ContainerInfo {
  const result = spawnSync(
    "docker",
    ["inspect", runtimeContainer, "--format", "{{.State.Status}}|{{.State.StartedAt}}"],
    { encoding: "utf8" },
  );
  if (result.status !== 0) {
    return {
      name: runtimeContainer,
      status: "missing",
      startedAtMs: null,
      detail: result.stderr.trim() || "container not found",
    };
  }
  const [statusToken, startedAt] = result.stdout.trim().split("|", 2);
  const startedAtMs = startedAt ? Date.parse(startedAt) : Number.NaN;
  if (statusToken !== "running") {
    return {
      name: runtimeContainer,
      status: "error",
      startedAtMs: Number.isFinite(startedAtMs) ? startedAtMs : null,
      detail: `container status: ${statusToken}`,
    };
  }
  return {
    name: runtimeContainer,
    status: "running",
    startedAtMs: Number.isFinite(startedAtMs) ? startedAtMs : null,
    detail: "",
  };
}

const PS_OUTPUT_FORMAT = "pid=,lstart=,command=";

export function redactCommandLineSecrets(command: string): string {
  return command
    .replace(/(Authorization\s*[:=]\s*Bearer\s+)[^\s"']+/gi, "$1<redacted>")
    .replace(/(Authorization\s*[:=]\s*Bearer\s*)[^\s"']+/gi, "$1<redacted>");
}

export function detectMcpRemoteProcesses(): readonly BridgeProcess[] {
  const result = spawnSync("ps", ["-axww", "-o", PS_OUTPUT_FORMAT], { encoding: "utf8" });
  if (result.status !== 0) return [];
  const lines = result.stdout.split("\n");
  const matches: BridgeProcess[] = [];
  for (const line of lines) {
    if (!MCP_BRIDGE_PROCESS_NEEDLES.some((needle) => line.includes(needle))) continue;
    if (line.includes(" grep ")) continue;
    const parsed = parsePsLine(line);
    if (parsed) matches.push(parsed);
  }
  return matches;
}

export function parsePsLine(line: string): BridgeProcess | null {
  // Example macOS line:
  //  "  72397 Mon May  4 22:07:05 2026 npm exec mcp-remote http://..."
  // PID, then a 5-token lstart "Day Mon DD HH:MM:SS YYYY", then command.
  const trimmed = line.replace(/^\s+/, "");
  const pidMatch = trimmed.match(/^(\d+)\s+(.+)$/);
  if (!pidMatch) return null;
  const pid = Number.parseInt(pidMatch[1], 10);
  if (!Number.isFinite(pid)) return null;
  const rest = pidMatch[2];

  // The next 5 whitespace-separated tokens make up lstart on macOS/BSD ps.
  const restTokens = rest.split(/\s+/);
  if (restTokens.length < 6) return null;
  const lstart = restTokens.slice(0, 5).join(" ");
  const command = redactCommandLineSecrets(restTokens.slice(5).join(" "));
  const startedAtMs = Date.parse(lstart);
  if (!Number.isFinite(startedAtMs)) return null;

  return { pid, lstart, startedAtMs, command };
}

export function buildLedgerSection(payload: Record<string, unknown>): LedgerSection {
  const ledgers = arrayOrEmpty(payload.ledgers) as readonly Record<string, unknown>[];
  const rows: LedgerRow[] = ledgers.map((ledger) => {
    const items = arrayOrEmpty(ledger.items) as readonly Record<string, unknown>[];
    const openItems = Array.isArray(ledger.open_items)
      ? (ledger.open_items as readonly unknown[]).length
      : items.filter((item) => (item.status as string | undefined) === "open").length;
    return {
      ledger_id: String(ledger.ledger_id ?? ""),
      status: typeof ledger.status === "string" ? (ledger.status as string) : undefined,
      itemCount: items.length,
      openItemCount: openItems,
    };
  });

  const totalCount =
    typeof payload.count === "number" ? (payload.count as number) : rows.length;
  const openCount = rows.filter((row) => row.openItemCount > 0).length;
  return {
    label: SECTION_LABEL_LEDGERS,
    totalCount,
    openCount,
    ledgers: rows,
    notes: [],
  };
}

export function buildBridgeSection(
  bridges: readonly BridgeProcess[],
  runtimeContainer: ContainerInfo,
): BridgeSection {
  const stale = bridges
    .map((bridge) => ({
      pid: bridge.pid,
      skewSeconds: bridgeStaleSkewSeconds(bridge.startedAtMs, runtimeContainer.startedAtMs),
    }))
    .filter((entry) => entry.skewSeconds > 0);

  const notes: string[] = [];
  if (runtimeContainer.status !== "running") {
    notes.push(`runtime container not running: ${runtimeContainer.detail}`);
  }
  if (bridges.length === 0) {
    notes.push("no MCP bridge process detected (Claude Desktop is not connected)");
  }
  if (stale.length > 0) {
    notes.push(
      `${stale.length} bridge(s) older than the current runtime container — restart Claude Desktop to refresh`,
    );
  }

  return {
    label: SECTION_LABEL_BRIDGE,
    bridges,
    runtimeContainer,
    staleBridges: stale,
    notes,
  };
}
