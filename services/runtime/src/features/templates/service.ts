import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";

import { isJsonObject } from "@datacore/runtime-contracts/json";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import { ConfigurationError, PermanentError } from "../../platform/errors/index.js";
import type {
  EventContext,
  StoredEvent,
} from "../../platform/events/envelope.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import type { TasksService } from "../tasks/service.js";

/**
 * Workflow templates surface saved task shapes that front-door agents can
 * instantiate without re-deriving the prompt. See ADR 0017.
 *
 * Templates are deploy-time configuration: a JSON document at the path named
 * by `DATACORE_WORKFLOW_TEMPLATES_PATH`. When the env var is unset, the
 * service exposes an empty template set and instantiate calls fail with a
 * 404-shape PermanentError.
 *
 * The instantiation path produces a regular `task_start` event by calling
 * `TasksService.startTask`. Two new context keys (`template_id` and
 * `template_version`) are stamped so audit can correlate the produced task
 * back to its template.
 *
 * No new event type is introduced.
 */

const REQUIRED_TEMPLATE_FIELDS = ["id", "version", "summary"] as const;

const OPTIONAL_TEMPLATE_FIELDS = [
  "task_type",
  "default_assigned_to",
  "task_id_prefix",
  "prompt",
] as const;

const ALL_TEMPLATE_FIELDS: ReadonlySet<string> = new Set<string>([
  ...REQUIRED_TEMPLATE_FIELDS,
  ...OPTIONAL_TEMPLATE_FIELDS,
]);

interface WorkflowTemplate {
  readonly defaultAssignedTo?: string;
  readonly id: string;
  readonly prompt?: string;
  readonly summary: string;
  readonly taskIdPrefix?: string;
  readonly taskType?: string;
  readonly version: string;
}

interface InstantiateTemplateInput {
  readonly assignedTo?: string;
  readonly extraContext?: EventContext;
  readonly project?: string;
  readonly source: string;
  readonly summaryOverride?: string;
  readonly taskId: string;
  readonly taskTypeOverride?: string;
  readonly templateId: string;
}

interface ListTemplatesInput {
  readonly id?: string;
}

interface ListTemplatesResponse {
  readonly count: number;
  readonly templates: readonly WorkflowTemplate[];
}

interface RawTemplateDocument {
  readonly templates?: unknown;
}

function readRequiredString(raw: Record<string, unknown>, field: string): string {
  const value = raw[field];
  if (typeof value !== "string" || !value.trim()) {
    throw new ConfigurationError(
      `Workflow template field "${field}" must be a non-empty string.`,
      500,
      { field, value },
    );
  }
  return value.trim();
}

function readOptionalString(
  raw: Record<string, unknown>,
  field: string,
): string | undefined {
  const value = raw[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || !value.trim()) {
    throw new ConfigurationError(
      `Workflow template field "${field}" must be a non-empty string when present.`,
      500,
      { field, value },
    );
  }
  return value.trim();
}

function normalizeTemplate(raw: unknown, index: number): WorkflowTemplate {
  if (!isJsonObject(raw)) {
    throw new ConfigurationError(
      `Workflow template entry [${index}] must be a JSON object.`,
      500,
      { index },
    );
  }

  const record = raw as Record<string, unknown>;

  for (const key of Object.keys(record)) {
    if (!ALL_TEMPLATE_FIELDS.has(key)) {
      throw new ConfigurationError(
        `Workflow template entry [${index}] has an unsupported field "${key}".`,
        500,
        { field: key, index, supportedFields: Array.from(ALL_TEMPLATE_FIELDS) },
      );
    }
  }

  const taskType = readOptionalString(record, "task_type");
  const defaultAssignedTo = readOptionalString(record, "default_assigned_to");
  const taskIdPrefix = readOptionalString(record, "task_id_prefix");
  const template: WorkflowTemplate = {
    id: readRequiredString(record, "id"),
    version: readRequiredString(record, "version"),
    summary: readRequiredString(record, "summary"),
    ...(taskType !== undefined ? { taskType } : {}),
    ...(defaultAssignedTo !== undefined ? { defaultAssignedTo } : {}),
    ...(taskIdPrefix !== undefined ? { taskIdPrefix } : {}),
    ...(typeof record.prompt === "string" && record.prompt.length > 0
      ? { prompt: record.prompt }
      : {}),
  };

  return template;
}

/**
 * Parse a workflow templates document. Throws ConfigurationError on any
 * structural problem. Caller is responsible for resolving the path; this
 * function reads it and rejects on read errors as well.
 */
export function loadWorkflowTemplates(
  configPath: string,
): readonly WorkflowTemplate[] {
  const resolvedPath = resolvePath(configPath);

  let raw: string;
  try {
    raw = readFileSync(resolvedPath, "utf8");
  } catch (error) {
    const detail = errorMessageOrFallback(error, "unknown read failure");
    throw new ConfigurationError(
      `Failed to read workflow templates config "${resolvedPath}": ${detail}`,
      500,
      { resolvedPath },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const detail = errorMessageOrFallback(error, "unknown parse failure");
    throw new ConfigurationError(
      `Workflow templates config "${resolvedPath}" is not valid JSON: ${detail}`,
      500,
      { resolvedPath },
    );
  }

  if (!isJsonObject(parsed)) {
    throw new ConfigurationError(
      `Workflow templates config "${resolvedPath}" must be a JSON object with a "templates" array.`,
      500,
      { resolvedPath },
    );
  }

  const document = parsed as RawTemplateDocument;
  if (!Array.isArray(document.templates)) {
    throw new ConfigurationError(
      `Workflow templates config "${resolvedPath}" must declare a "templates" array.`,
      500,
      { resolvedPath },
    );
  }

  const templates = document.templates.map((entry, index) =>
    normalizeTemplate(entry, index),
  );

  const seen = new Set<string>();
  for (const template of templates) {
    if (seen.has(template.id)) {
      throw new ConfigurationError(
        `Duplicate workflow template id "${template.id}".`,
        500,
        { id: template.id },
      );
    }
    seen.add(template.id);
  }

  return templates;
}

function templateToApiShape(
  template: WorkflowTemplate,
): Record<string, unknown> {
  return {
    id: template.id,
    version: template.version,
    summary: template.summary,
    ...(template.taskType ? { task_type: template.taskType } : {}),
    ...(template.defaultAssignedTo
      ? { default_assigned_to: template.defaultAssignedTo }
      : {}),
    ...(template.taskIdPrefix
      ? { task_id_prefix: template.taskIdPrefix }
      : {}),
    ...(template.prompt !== undefined ? { prompt: template.prompt } : {}),
  };
}

export class WorkflowTemplatesService {
  private readonly templatesById: ReadonlyMap<string, WorkflowTemplate>;

  constructor(
    private readonly tasksService: TasksService,
    templates: readonly WorkflowTemplate[],
  ) {
    this.templatesById = new Map(
      templates.map((template) => [template.id, template]),
    );
  }

  listTemplates(input: ListTemplatesInput): ListTemplatesResponse {
    if (input.id) {
      const template = this.templatesById.get(input.id);
      if (!template) {
        return { count: 0, templates: [] };
      }
      return { count: 1, templates: [template] };
    }
    const all = Array.from(this.templatesById.values());
    return { count: all.length, templates: all };
  }

  toApiTemplate(template: WorkflowTemplate): Record<string, unknown> {
    return templateToApiShape(template);
  }

  toApiListResponse(
    response: ListTemplatesResponse,
  ): Record<string, unknown> {
    return {
      count: response.count,
      templates: response.templates.map(templateToApiShape),
    };
  }

  async instantiate(
    input: InstantiateTemplateInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<StoredEvent> {
    const template = this.templatesById.get(input.templateId);
    if (!template) {
      throw new PermanentError(
        `Workflow template "${input.templateId}" not found.`,
        404,
        { templateId: input.templateId },
      );
    }

    const summary = input.summaryOverride ?? template.summary;
    const assignedTo = input.assignedTo ?? template.defaultAssignedTo;
    const taskType = input.taskTypeOverride ?? template.taskType;

    const baseContext: EventContext = {
      template_id: template.id,
      template_version: template.version,
      ...(template.prompt !== undefined ? { template_prompt: template.prompt } : {}),
    };

    const mergedContext: EventContext = input.extraContext
      ? { ...baseContext, ...input.extraContext }
      : baseContext;

    return this.tasksService.startTask(
      {
        ...(assignedTo ? { assignedTo } : {}),
        context: mergedContext,
        ...(input.project ? { project: input.project } : {}),
        source: input.source,
        summary,
        taskId: input.taskId,
        ...(taskType ? { taskType } : {}),
      },
      identity,
    );
  }
}
