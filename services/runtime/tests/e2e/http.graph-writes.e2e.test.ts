import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import {
  RUNTIME_EVENTS_PATH,
  RUNTIME_GRAPH_EVENTS_IDEMPOTENT_PATH,
  RUNTIME_GRAPH_EVENTS_PATH,
  RUNTIME_GRAPH_PROJECTS_REGISTER_PATH,
} from "@datacore/runtime-contracts";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const apiKey = "http-graph-writes-test-api-key";
const encryptionKey = "http-graph-writes-test-encryption-key";
const defaultProject = `http-graph-default-${randomUUID().slice(0, 8)}`;
let serverPort = 0; // OS-assigned; read back from the started server

let runtime: RunningServer | undefined;
let pool: Pool | undefined;
const createdProjects = [defaultProject];

async function httpRequest(path: string, init: RequestInit): Promise<Response> {
  return fetch(`http://127.0.0.1:${serverPort}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

describe("Runtime HTTP graph write surfaces (requires DATACORE_TEST_DATABASE_URL)", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error("DATACORE_TEST_DATABASE_URL is required for HTTP graph write e2e coverage.");
    }

    pool = new Pool({ connectionString: databaseUrl });
    runtime = await startRuntimeServer({
      databaseUrl,
      defaultProject,
      encryptionKey,
      httpApiKey: apiKey,
      httpPort: 0,
      searchBackend: "postgres",
      storageBackend: "postgres",
    });
    serverPort = runtime.port;
  });

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM projected_facts WHERE project = ANY($1::text[])", [createdProjects]);
      await pool.query("SET datacore.allow_event_mutation = 'on'");
      await pool.query("DELETE FROM events WHERE project = ANY($1::text[])", [createdProjects]);
      await pool.query("RESET datacore.allow_event_mutation");
    }
    await runtime?.shutdown();
    await pool?.end();
  });

  test("registers and appends graph events through HTTP, including idempotent repeats", async () => {
    const project = `http-graph-${randomUUID().slice(0, 8)}`;
    createdProjects.push(project);

    const register = await httpRequest(RUNTIME_GRAPH_PROJECTS_REGISTER_PATH, {
      method: "POST",
      body: JSON.stringify({
        content: "Register the graph project envelope.",
        context: { label: "HTTP graph" },
        project,
        source: "human:claude-desktop",
      }),
    });
    expect(register.status).toBe(201);
    const registerPayload = (await register.json()) as { front_door_action: string; event: { type: string; project: string } };
    expect(registerPayload).toMatchObject({
      front_door_action: "register_project_graph",
      event: { project, type: "project_register" },
    });

    const append = await httpRequest(RUNTIME_GRAPH_EVENTS_PATH, {
      method: "POST",
      body: JSON.stringify({
        content: "Register README doc node.",
        context: {
          kind: "markdown_document",
          node_id: "doc:file:README.md",
          path: "README.md",
        },
        project,
        source: "extractor:markdown-docs",
        type: "doc_node",
      }),
    });
    expect(append.status).toBe(201);
    const appendPayload = (await append.json()) as { front_door_action: string; event: { type: string } };
    expect(appendPayload).toMatchObject({
      front_door_action: "append_graph_event",
      event: { type: "doc_node" },
    });

    const idempotentInput = {
      content: "Register graph service code node.",
      context: {
        kind: "typescript_file",
        node_id: "code:file:src/graph.ts",
        path: "src/graph.ts",
      },
      project,
      source: "extractor:typescript-imports",
      type: "code_node",
    };
    const first = await httpRequest(RUNTIME_GRAPH_EVENTS_IDEMPOTENT_PATH, {
      method: "POST",
      body: JSON.stringify(idempotentInput),
    });
    const second = await httpRequest(RUNTIME_GRAPH_EVENTS_IDEMPOTENT_PATH, {
      method: "POST",
      body: JSON.stringify(idempotentInput),
    });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const firstPayload = (await first.json()) as {
      event: { event_id: string; type: string };
      graph_identity_key: string;
      inserted: boolean;
    };
    const secondPayload = (await second.json()) as {
      event: { event_id: string; type: string };
      graph_identity_key: string;
      inserted: boolean;
    };
    expect(firstPayload.inserted).toBe(true);
    expect(secondPayload.inserted).toBe(false);
    expect(secondPayload.event.event_id).toBe(firstPayload.event.event_id);
    expect(secondPayload.graph_identity_key).toBe(firstPayload.graph_identity_key);
    expect(firstPayload.event.type).toBe("code_node");

    const events = await fetch(
      `http://127.0.0.1:${serverPort}${RUNTIME_EVENTS_PATH}?project=${encodeURIComponent(project)}`,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
      },
    );
    expect(events.status).toBe(200);
    const eventsPayload = (await events.json()) as { count: number; events: Array<{ type: string }> };
    expect(eventsPayload.count).toBe(3);
    expect(eventsPayload.events.map((event) => event.type).sort()).toEqual([
      "code_node",
      "doc_node",
      "project_register",
    ]);
  });
});
