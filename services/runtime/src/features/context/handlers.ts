import {
  jsonResponse,
  normalizeTopLevelStrings,
  readJsonObject,
} from "../../platform/http/index.js";
import {
  createValidationService,
  toSchemaValidationConfigurationError,
  type ValidationService,
} from "../../platform/validation/index.js";
import type { ContextService } from "./service.js";

// One validation service per process — same pattern as envelope.ts.
// Loads all schemas under contracts/ once; validateAgainst() is a
// Map lookup on the hot path.
const validation: ValidationService = createValidationService();
const WARM_START_SCHEMA_KEY = "http/warm-start-request.json";

export async function handleWarmStart(
  request: Request,
  contextService: ContextService,
): Promise<Response> {
  const payload = normalizeTopLevelStrings(await readJsonObject(request));

  // Every constraint — required "agent", minLength on strings, integer
  // bounds on limit/budget_tokens, additionalProperties: false — is
  // enforced by contracts/http/warm-start-request.json. No hand-written
  // readers needed; after validation the types are what the schema says.
  const errors = validation.validateAgainst(WARM_START_SCHEMA_KEY, payload);
  if (errors.length > 0) {
    throw toSchemaValidationConfigurationError(errors);
  }

  const validated = payload as {
    agent: string;
    project?: string;
    limit?: number;
    budget_tokens?: number;
    task_id?: string;
  };

  const response = await contextService.assembleWarmStart({
    agent: validated.agent.trim(),
    budgetTokens: validated.budget_tokens,
    limit: validated.limit,
    project: validated.project,
    taskId: validated.task_id,
  });

  return jsonResponse(response);
}
