import { jsonResponse } from "../../platform/http/index.js";
import { toApiEnvelope } from "../memory/handlers.js";
import { parseOptionalIntegerQueryParameter } from "../shared/query.js";
import type {
  QuestionsResponse,
  QuestionThread,
} from "./service.js";
import type { QuestionsService } from "./service.js";

function toApiQuestionThread(question: QuestionThread): Record<string, unknown> {
  return {
    answer: question.answer ? toApiEnvelope(question.answer) : undefined,
    directed_to: question.directedTo,
    question: toApiEnvelope(question.question),
    status: question.status,
    task_id: question.taskId,
    thread_id: question.threadId,
  };
}

export function toApiQuestionsResponse(
  response: QuestionsResponse,
): Record<string, unknown> {
  return {
    count: response.count,
    project: response.project,
    questions: response.questions.map(toApiQuestionThread),
    status_filter: response.statusFilter,
  };
}

export async function handleListQuestions(
  request: Request,
  questionsService: QuestionsService,
): Promise<Response> {
  const url = new URL(request.url);
  const result = await questionsService.listQuestions({
    directedTo: url.searchParams.get("directed_to") ?? undefined,
    limit: parseOptionalIntegerQueryParameter(
      url.searchParams.get("limit"),
      "limit",
    ),
    project: url.searchParams.get("project") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    taskId: url.searchParams.get("task_id") ?? undefined,
  });

  return jsonResponse(toApiQuestionsResponse(result));
}
