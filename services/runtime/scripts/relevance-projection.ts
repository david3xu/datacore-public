#!/usr/bin/env bun

import { writeFileSync } from "node:fs";

import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { RUNTIME_EVENTS_PATH } from "@datacore/runtime-contracts/runtime-http-paths";
import type { StoredEvent } from "../src/platform/events/envelope.js";
import {
  MEMORY_PROJECTION_EVENT_TYPES,
  buildRelevanceProjectionManifest,
  projectionManifestStatus,
  readRelevanceProjectionManifest,
  writeRelevanceProjectionManifest,
} from "../src/features/memory/relevance-projection.js";
import { LIMIT_MAX } from "../src/platform/contracts/bounds.js";

interface Options {
  readonly command: "backfill" | "drift-check" | "rebuild" | "status";
  readonly limit: number;
  readonly output: string;
  readonly project?: string;
  readonly runtimeUrl: string;
  readonly token?: string;
}

function usage(): never {
  console.error(`Usage: bun run scripts/relevance-projection.ts <rebuild|backfill|status|drift-check> --runtime-url=<url> --output=<manifest> (--token=<events:read token> or DATACORE_RUNTIME_BEARER_TOKEN) [--project=<project>] [--limit=<n>]`);
  process.exit(2);
}

function parseArgs(argv: readonly string[]): Options {
  const [command, ...flags] = argv;
  if (!command || !["rebuild", "backfill", "status", "drift-check"].includes(command)) {
    usage();
  }

  const values = new Map<string, string>();
  for (const flag of flags) {
    if (!flag.startsWith("--") || !flag.includes("=")) {
      usage();
    }
    const [key, ...rest] = flag.slice(2).split("=");
    values.set(key, rest.join("="));
  }

  const runtimeUrl = values.get("runtime-url")?.trim();
  const output = values.get("output")?.trim();
  if (!runtimeUrl || !output) {
    usage();
  }

  const rawLimit = values.get("limit")?.trim();
  const limit = rawLimit ? Number.parseInt(rawLimit, 10) : LIMIT_MAX;
  if (!Number.isInteger(limit) || limit < 1 || limit > LIMIT_MAX) {
    console.error(`--limit must be an integer between 1 and ${LIMIT_MAX}.`);
    process.exit(2);
  }

  return {
    command: command as Options["command"],
    limit,
    output,
    project: values.get("project")?.trim() || undefined,
    runtimeUrl: runtimeUrl.replace(/\/+$/, ""),
    token: values.get("token")?.trim() || process.env.DATACORE_RUNTIME_BEARER_TOKEN?.trim() || undefined,
  };
}

function toStoredEvent(raw: Record<string, unknown>): StoredEvent {
  return {
    content: typeof raw.content === "string" ? raw.content : "",
    context: raw.context && typeof raw.context === "object"
      ? raw.context as StoredEvent["context"]
      : undefined,
    eventId: typeof raw.event_id === "string" ? raw.event_id : "",
    project: typeof raw.project === "string" ? raw.project : "default",
    source: typeof raw.source === "string" ? raw.source : "unknown",
    timestamp: typeof raw.timestamp === "string" ? raw.timestamp : new Date(0).toISOString(),
    type: typeof raw.type === "string" ? raw.type : "note",
  };
}

async function fetchProjectionEvents(options: Options): Promise<readonly StoredEvent[]> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }

  const events = new Map<string, StoredEvent>();
  for (const type of MEMORY_PROJECTION_EVENT_TYPES) {
    const url = new URL(`${options.runtimeUrl}${RUNTIME_EVENTS_PATH}`);
    url.searchParams.set("type", type);
    url.searchParams.set("limit", `${options.limit}`);
    if (options.project) {
      url.searchParams.set("project", options.project);
    }

    const response = await fetch(url, { headers });
    if (!response.ok) {
      throw new Error(`Runtime event read failed for ${type}: ${response.status} ${await response.text()}`);
    }

    const body = await response.json() as { events?: Array<Record<string, unknown>> };
    for (const event of body.events ?? []) {
      const storedEvent = toStoredEvent(event);
      if (storedEvent.eventId) {
        events.set(storedEvent.eventId, storedEvent);
      }
    }
  }

  return [...events.values()];
}

async function main(): Promise<void> {
  const options = parseArgs(Bun.argv.slice(2));
  if (!options.token) {
    console.error("Pass --token or set DATACORE_RUNTIME_BEARER_TOKEN (needs events:read).");
    process.exit(2);
  }
  const events = await fetchProjectionEvents(options);

  if (options.command === "rebuild" || options.command === "backfill") {
    const manifest = buildRelevanceProjectionManifest(events);
    await writeRelevanceProjectionManifest(options.output, manifest);
    writeFileSync(
      process.stdout.fd,
      `${JSON.stringify({
        event_count: manifest.event_count,
        output: options.output,
        status: "ready",
      }, null, 2)}\n`,
    );
    return;
  }

  const manifest = await readRelevanceProjectionManifest(options.output);
  const status = manifest ? projectionManifestStatus(manifest, events) : "rebuild_required";
  writeFileSync(
    process.stdout.fd,
    `${JSON.stringify({
      event_count: events.length,
      output: options.output,
      status,
    }, null, 2)}\n`,
  );
}

main().catch((error: unknown) => {
  const message = errorMessage(error);
  console.error(`relevance-projection: ${message}`);
  process.exit(1);
});
