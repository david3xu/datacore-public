import { describe, expect, test } from "bun:test";

import type { StorageAdapter } from "../../src/adapters/storage/contract.ts";
import { MemoryService } from "../../src/features/memory/service.ts";
import type { StoredEvent } from "../../src/platform/events/envelope.ts";

class StubStorageAdapter implements StorageAdapter {
  readonly appended: StoredEvent[] = [];
  readonly idempotentAppended: StoredEvent[] = [];

  async init(): Promise<void> {}

  async append(event: StoredEvent): Promise<StoredEvent> {
    this.appended.push(event);
    return event;
  }

  async appendIdempotent(event: StoredEvent): Promise<{ readonly event: StoredEvent; readonly inserted: boolean }> {
    this.idempotentAppended.push(event);
    return {
      event,
      inserted: this.idempotentAppended.length === 1,
    };
  }

  async listRecent(): Promise<StoredEvent[]> {
    return [];
  }

  async healthcheck(): Promise<{ healthy: boolean }> {
    return { healthy: true };
  }

  async eventCount(): Promise<number | null> {
    return 0;
  }

  async projectedFactCount(): Promise<number | null> {
    return 0;
  }

  async listTaskHistory(): Promise<{ readonly events: readonly StoredEvent[]; readonly totalTasks: number }> {
    return { events: [], totalTasks: 0 };
  }

  async listFacts(): Promise<readonly []> {
    return [];
  }

  async rebuildFactsProjection(): Promise<{ rebuilt: number }> {
    return { rebuilt: 0 };
  }

  async findActiveAgentById(): Promise<null> {
    return null;
  }

  async findActiveAgentByTokenDigest(): Promise<null> {
    return null;
  }

  async createAgent() {
    throw new Error("not implemented");
  }

  async revokeAgent(): Promise<null> {
    return null;
  }

  async listAgents(): Promise<readonly []> {
    return [];
  }

  async claimTaskLease() {
    throw new Error("not implemented");
  }

  async getActiveTaskLease(): Promise<null> {
    return null;
  }

  async releaseTaskLease(): Promise<null> {
    return null;
  }
}

describe("MemoryService appendEventIdempotent", () => {
  test("uses the storage adapter idempotent append when available", async () => {
    const storage = new StubStorageAdapter();
    const service = new MemoryService(storage, {} as never);

    const first = await service.appendEventIdempotent(
      {
        content: "Register graph node.",
        context: {
          graph_identity_key: "sha256:graph-key",
          kind: "markdown_document",
          node_id: "doc:file:README.md",
          path: "README.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_node",
      },
      "123e4567-e89b-12d3-a456-426614174000",
    );
    const second = await service.appendEventIdempotent(
      {
        content: "Register graph node.",
        context: {
          graph_identity_key: "sha256:graph-key",
          kind: "markdown_document",
          node_id: "doc:file:README.md",
          path: "README.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_node",
      },
      "123e4567-e89b-12d3-a456-426614174000",
    );

    expect(storage.appended).toEqual([]);
    expect(storage.idempotentAppended).toHaveLength(2);
    expect(first.inserted).toBe(true);
    expect(second.inserted).toBe(false);
    expect(first.event.eventId).toBe("123e4567-e89b-12d3-a456-426614174000");
    expect(second.event.eventId).toBe("123e4567-e89b-12d3-a456-426614174000");
  });
});
