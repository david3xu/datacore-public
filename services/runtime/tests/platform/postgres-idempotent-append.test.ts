import { describe, expect, test } from "bun:test";

import { PermanentError } from "../../src/platform/errors/index.ts";
import { PostgresEventStore } from "../../src/adapters/storage/postgres/index.ts";
import type { StoredEvent } from "../../src/platform/events/envelope.ts";

class FakeClient {
  readonly queries: Array<{ sql: string; values: readonly unknown[] | undefined }> = [];

  constructor(
    private readonly appendRow: Record<string, unknown>,
  ) {}

  async query(sql: string, values?: readonly unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    this.queries.push({ sql, values });

    if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
      return { rows: [] };
    }

    if (sql.includes("WITH inserted AS (")) {
      return { rows: [this.appendRow] };
    }

    throw new Error(`Unexpected query: ${sql}`);
  }

  release(): void {}
}

class FakePool {
  constructor(private readonly client: FakeClient) {}

  async connect(): Promise<FakeClient> {
    return this.client;
  }

  async query(): Promise<{ rows: [] }> {
    return { rows: [] };
  }
}

function createStoredEvent(): StoredEvent {
  return {
    content: "Register graph node.",
    context: {
      graph_identity_key: "sha256:graph-key",
      kind: "markdown_document",
      node_id: "doc:file:README.md",
      path: "README.md",
    },
    eventId: "123e4567-e89b-12d3-a456-426614174000",
    project: "project-a",
    source: "extractor:markdown-docs",
    timestamp: "2026-05-10T12:00:00.000Z",
    type: "doc_node",
  };
}

describe("PostgresEventStore appendIdempotent", () => {
  test("treats the same event id plus same payload as idempotent even if the stored timestamp differs", async () => {
    const event = createStoredEvent();
    const client = new FakeClient({
      content: event.content,
      context: event.context,
      event_id: event.eventId,
      inserted: false,
      project: event.project,
      source: event.source,
      timestamp: "2026-05-10T11:59:00.000Z",
      type: event.type,
    });
    const store = new PostgresEventStore(new FakePool(client) as never);

    const result = await store.appendIdempotent(event);

    expect(result).toEqual({
      event: {
        ...event,
        timestamp: "2026-05-10T11:59:00.000Z",
      },
      inserted: false,
    });
  });

  test("rejects a reused event id when the stored payload differs", async () => {
    const event = createStoredEvent();
    const client = new FakeClient({
      content: "Different payload",
      context: event.context,
      event_id: event.eventId,
      inserted: false,
      project: event.project,
      source: event.source,
      timestamp: event.timestamp,
      type: event.type,
    });
    const store = new PostgresEventStore(new FakePool(client) as never);

    await expect(store.appendIdempotent(event)).rejects.toBeInstanceOf(PermanentError);
  });
});
