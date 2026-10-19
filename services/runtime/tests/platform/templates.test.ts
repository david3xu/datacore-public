import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

import {
  loadWorkflowTemplates,
  WorkflowTemplatesService,
  type WorkflowTemplate,
} from "../../src/features/templates/service.ts";
import {
  ConfigurationError,
  PermanentError,
} from "../../src/platform/errors/index.ts";
import type { TasksService } from "../../src/features/tasks/service.ts";
import type {
  EventContext,
  StoredEvent,
} from "../../src/platform/events/envelope.ts";
import type { AuthenticatedRequestIdentity } from "../../src/platform/identity/index.ts";

const tempDirs = new Set<string>();

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `templates-test-${randomUUID().slice(0, 8)}-`));
  tempDirs.add(dir);
  return dir;
}

async function writeDoc(contents: unknown): Promise<string> {
  const dir = await makeTempDir();
  const path = join(dir, "templates.json");
  await writeFile(path, JSON.stringify(contents, null, 2), "utf8");
  return path;
}

afterEach(async () => {
  await Promise.all(
    Array.from(tempDirs).map((d) => rm(d, { recursive: true, force: true })),
  );
  tempDirs.clear();
});

interface RecordedStartTask {
  readonly identity?: AuthenticatedRequestIdentity;
  readonly input: {
    readonly assignedTo?: string;
    readonly context?: EventContext;
    readonly project?: string;
    readonly source: string;
    readonly status?: string;
    readonly summary: string;
    readonly taskId: string;
    readonly taskType?: string;
  };
}

function makeStubTasksService(recorded: RecordedStartTask[]): TasksService {
  // Minimal stub: records the call and returns a fake StoredEvent. Type-cast through
  // unknown because the real TasksService has many other methods the templates code
  // does not exercise.
  const stub = {
    async startTask(input: RecordedStartTask["input"], identity?: AuthenticatedRequestIdentity): Promise<StoredEvent> {
      recorded.push({ identity, input });
      const stored: StoredEvent = {
        content: input.summary,
        context: input.context,
        eventId: `evt-${randomUUID().slice(0, 8)}`,
        project: input.project ?? "test-default",
        source: input.source,
        timestamp: new Date().toISOString(),
        type: "task_start",
      } as StoredEvent;
      return stored;
    },
  };
  return stub as unknown as TasksService;
}

const SAMPLE_TEMPLATES: readonly WorkflowTemplate[] = [
  {
    id: "smoke",
    version: "v1",
    summary: "Smoke test",
    taskType: "verification",
    defaultAssignedTo: "test-front-door",
    taskIdPrefix: "TEST-SMOKE",
    prompt: "Run the smoke test",
  },
  {
    id: "audit",
    version: "v1",
    summary: "Audit code",
  },
];

describe("loadWorkflowTemplates", () => {
  test("loads a happy-path document", async () => {
    const path = await writeDoc({
      templates: [
        {
          id: "smoke",
          version: "v1",
          summary: "Smoke test",
          task_type: "verification",
          default_assigned_to: "test-front-door",
          task_id_prefix: "TEST-SMOKE",
          prompt: "Run the smoke test",
        },
      ],
    });
    const templates = loadWorkflowTemplates(path);
    expect(templates).toHaveLength(1);
    expect(templates[0]).toEqual(SAMPLE_TEMPLATES[0]);
  });

  test("loads multiple templates with mixed optional fields", async () => {
    const path = await writeDoc({
      templates: [
        { id: "a", version: "v1", summary: "A" },
        { id: "b", version: "v2", summary: "B", task_type: "audit" },
      ],
    });
    const templates = loadWorkflowTemplates(path);
    expect(templates).toHaveLength(2);
    expect(templates[0]).toEqual({ id: "a", version: "v1", summary: "A" });
    expect(templates[1].taskType).toBe("audit");
  });

  test("rejects missing file", () => {
    const path = join(tmpdir(), `does-not-exist-${randomUUID()}.json`);
    expect(() => loadWorkflowTemplates(path)).toThrow(ConfigurationError);
  });

  test("rejects malformed JSON", async () => {
    const dir = await makeTempDir();
    const path = join(dir, "bad.json");
    await writeFile(path, "{ not-json", "utf8");
    expect(() => loadWorkflowTemplates(path)).toThrow(/not valid JSON/);
  });

  test("rejects array document instead of object", async () => {
    const path = await writeDoc(["not", "an", "object"]);
    expect(() => loadWorkflowTemplates(path)).toThrow(/must be a JSON object/);
  });

  test("rejects document missing templates array", async () => {
    const path = await writeDoc({ wrong_key: [] });
    expect(() => loadWorkflowTemplates(path)).toThrow(/must declare a "templates" array/);
  });

  test("rejects template missing required field", async () => {
    const path = await writeDoc({
      templates: [{ id: "a", version: "v1" }],
    });
    expect(() => loadWorkflowTemplates(path)).toThrow(/summary/);
  });

  test("rejects template with unsupported field", async () => {
    const path = await writeDoc({
      templates: [
        {
          id: "a",
          version: "v1",
          summary: "Summary",
          unknown_field: "rejected",
        },
      ],
    });
    expect(() => loadWorkflowTemplates(path)).toThrow(/unsupported field "unknown_field"/);
  });

  test("rejects duplicate template ids", async () => {
    const path = await writeDoc({
      templates: [
        { id: "dup", version: "v1", summary: "first" },
        { id: "dup", version: "v2", summary: "second" },
      ],
    });
    expect(() => loadWorkflowTemplates(path)).toThrow(/Duplicate workflow template id "dup"/);
  });

  test("rejects optional field with empty string", async () => {
    const path = await writeDoc({
      templates: [
        { id: "a", version: "v1", summary: "S", task_type: "  " },
      ],
    });
    expect(() => loadWorkflowTemplates(path)).toThrow(/non-empty string when present/);
  });
});

describe("WorkflowTemplatesService.listTemplates", () => {
  test("returns all templates when no id filter", () => {
    const recorded: RecordedStartTask[] = [];
    const svc = new WorkflowTemplatesService(makeStubTasksService(recorded), SAMPLE_TEMPLATES);
    const r = svc.listTemplates({});
    expect(r.count).toBe(2);
    expect(r.templates.map((t) => t.id)).toEqual(["smoke", "audit"]);
  });

  test("returns only matching template when id filter set", () => {
    const recorded: RecordedStartTask[] = [];
    const svc = new WorkflowTemplatesService(makeStubTasksService(recorded), SAMPLE_TEMPLATES);
    const r = svc.listTemplates({ id: "audit" });
    expect(r.count).toBe(1);
    expect(r.templates[0].id).toBe("audit");
  });

  test("returns empty when id does not match", () => {
    const recorded: RecordedStartTask[] = [];
    const svc = new WorkflowTemplatesService(makeStubTasksService(recorded), SAMPLE_TEMPLATES);
    const r = svc.listTemplates({ id: "no-such-template" });
    expect(r.count).toBe(0);
    expect(r.templates).toEqual([]);
  });

  test("toApiListResponse uses snake_case keys for optional fields", () => {
    const recorded: RecordedStartTask[] = [];
    const svc = new WorkflowTemplatesService(makeStubTasksService(recorded), SAMPLE_TEMPLATES);
    const apiR = svc.toApiListResponse(svc.listTemplates({ id: "smoke" })) as {
      readonly count: number;
      readonly templates: ReadonlyArray<Record<string, unknown>>;
    };
    expect(apiR.count).toBe(1);
    const t = apiR.templates[0];
    expect(t.id).toBe("smoke");
    expect(t.task_type).toBe("verification");
    expect(t.default_assigned_to).toBe("test-front-door");
    expect(t.task_id_prefix).toBe("TEST-SMOKE");
    // No camelCase leaking out
    expect(t).not.toHaveProperty("taskType");
    expect(t).not.toHaveProperty("defaultAssignedTo");
  });

  test("empty service exposes empty list", () => {
    const recorded: RecordedStartTask[] = [];
    const svc = new WorkflowTemplatesService(makeStubTasksService(recorded), []);
    expect(svc.listTemplates({}).count).toBe(0);
  });
});

describe("WorkflowTemplatesService.instantiate", () => {
  test("delegates to startTask with template defaults", async () => {
    const recorded: RecordedStartTask[] = [];
    const svc = new WorkflowTemplatesService(makeStubTasksService(recorded), SAMPLE_TEMPLATES);

    await svc.instantiate({
      templateId: "smoke",
      source: "test-source",
      taskId: "TEST-SMOKE-001",
    });

    expect(recorded).toHaveLength(1);
    const call = recorded[0]!;
    expect(call.input.summary).toBe("Smoke test");
    expect(call.input.taskType).toBe("verification");
    expect(call.input.assignedTo).toBe("test-front-door");
    expect(call.input.context).toMatchObject({
      template_id: "smoke",
      template_version: "v1",
      template_prompt: "Run the smoke test",
    });
  });

  test("caller overrides win over template defaults", async () => {
    const recorded: RecordedStartTask[] = [];
    const svc = new WorkflowTemplatesService(makeStubTasksService(recorded), SAMPLE_TEMPLATES);

    await svc.instantiate({
      templateId: "smoke",
      source: "test-source",
      taskId: "TEST-SMOKE-002",
      assignedTo: "override-agent",
      taskTypeOverride: "audit-override",
      summaryOverride: "Override summary",
    });

    const call = recorded[0]!;
    expect(call.input.summary).toBe("Override summary");
    expect(call.input.taskType).toBe("audit-override");
    expect(call.input.assignedTo).toBe("override-agent");
  });

  test("merges extraContext with template context (extra wins on conflict)", async () => {
    const recorded: RecordedStartTask[] = [];
    const svc = new WorkflowTemplatesService(makeStubTasksService(recorded), SAMPLE_TEMPLATES);

    await svc.instantiate({
      templateId: "smoke",
      source: "test-source",
      taskId: "TEST-SMOKE-003",
      extraContext: {
        custom_key: "custom-value",
        template_id: "explicit-override",
      },
    });

    const call = recorded[0]!;
    expect(call.input.context).toMatchObject({
      custom_key: "custom-value",
      template_id: "explicit-override",
      template_version: "v1",
    });
  });

  test("uses template with no defaults", async () => {
    const recorded: RecordedStartTask[] = [];
    const svc = new WorkflowTemplatesService(makeStubTasksService(recorded), SAMPLE_TEMPLATES);

    await svc.instantiate({
      templateId: "audit",
      source: "test-source",
      taskId: "TEST-AUDIT-001",
    });

    const call = recorded[0]!;
    expect(call.input.summary).toBe("Audit code");
    expect(call.input.taskType).toBeUndefined();
    expect(call.input.assignedTo).toBeUndefined();
    expect(call.input.context).toEqual({
      template_id: "audit",
      template_version: "v1",
    });
  });

  test("throws PermanentError 404 for unknown template id", async () => {
    const recorded: RecordedStartTask[] = [];
    const svc = new WorkflowTemplatesService(makeStubTasksService(recorded), SAMPLE_TEMPLATES);

    await expect(
      svc.instantiate({
        templateId: "no-such-template",
        source: "test-source",
        taskId: "TEST-MISSING",
      }),
    ).rejects.toThrow(PermanentError);
    expect(recorded).toHaveLength(0);
  });

  test("threads project through to startTask", async () => {
    const recorded: RecordedStartTask[] = [];
    const svc = new WorkflowTemplatesService(makeStubTasksService(recorded), SAMPLE_TEMPLATES);

    await svc.instantiate({
      templateId: "audit",
      source: "test-source",
      taskId: "TEST-AUDIT-002",
      project: "test-project-X",
    });

    expect(recorded[0]!.input.project).toBe("test-project-X");
  });
});
