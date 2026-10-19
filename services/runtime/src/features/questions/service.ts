import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { ConfigurationError } from "../../platform/errors/index.js";
import type { StorageAdapter } from "../../adapters/storage/contract.js";
import type { StoredEvent } from "../../platform/events/envelope.js";
import { LIMIT_DEFAULT, LIMIT_MAX } from "../../platform/contracts/bounds.js";
import {
  normalizeBoundedInteger,
  resolveProjectScope,
} from "../shared/query.js";

type QuestionStatusFilter = "all" | "answered" | "open";
type QuestionStatus = "answered" | "open";

interface ListQuestionsInput {
  readonly directedTo?: string;
  readonly limit?: number;
  readonly project?: string;
  readonly status?: string;
  readonly taskId?: string;
}

export interface QuestionThread {
  readonly answer?: StoredEvent;
  readonly directedTo?: string;
  readonly question: StoredEvent;
  readonly status: QuestionStatus;
  readonly taskId?: string;
  readonly threadId: string;
}

export interface QuestionsResponse {
  readonly count: number;
  readonly project: string;
  readonly questions: readonly QuestionThread[];
  readonly statusFilter: QuestionStatusFilter;
}

const QUESTION_STATUS_FILTERS = new Set<QuestionStatusFilter>([
  "all",
  "answered",
  "open",
]);

function normalizeStatusFilter(value: string | undefined): QuestionStatusFilter {
  if (!value || !value.trim()) {
    return "open";
  }

  const normalized = value.trim();
  if (QUESTION_STATUS_FILTERS.has(normalized as QuestionStatusFilter)) {
    return normalized as QuestionStatusFilter;
  }

  throw new ConfigurationError(
    '"status" must be one of: open, answered, all.',
    422,
    {
      parameter: "status",
      value,
    },
  );
}

// Canonical open-question threading. HTTP GET /api/v1/questions and MCP
// get_questions both call QuestionsService.listQuestions — keep projections
// in lockstep when changing thread resolution.
function threadIdForQuestion(event: StoredEvent): string {
  return readOptionalString(event.context?.thread_id) ?? event.eventId;
}

function threadIdForAnswer(event: StoredEvent): string | undefined {
  return readOptionalString(event.context?.thread_id);
}

function sortNewestFirst(events: readonly StoredEvent[]): StoredEvent[] {
  return [...events].sort((left, right) => right.timestamp.localeCompare(left.timestamp));
}

export class QuestionsService {
  constructor(private readonly eventStore: StorageAdapter) {}

  async listQuestions(input: ListQuestionsInput): Promise<QuestionsResponse> {
    const projectScope = resolveProjectScope(input.project);
    const limit = normalizeBoundedInteger(input.limit, {
      defaultValue: LIMIT_DEFAULT,
      maxValue: LIMIT_MAX,
      parameter: "limit",
    });
    const statusFilter = normalizeStatusFilter(input.status);
    const directedToFilter = readOptionalString(input.directedTo);
    const taskIdFilter = readOptionalString(input.taskId);

    const [questionEvents, answerEvents] = await Promise.all([
      this.eventStore.listRecent({
        limit: LIMIT_MAX,
        projects: projectScope.projects,
        type: "question",
      }),
      this.eventStore.listRecent({
        limit: LIMIT_MAX,
        projects: projectScope.projects,
        type: "answer",
      }),
    ]);

    const latestAnswerByThread = new Map<string, StoredEvent>();
    for (const answer of sortNewestFirst(answerEvents)) {
      const threadId = threadIdForAnswer(answer);
      if (!threadId || latestAnswerByThread.has(threadId)) {
        continue;
      }
      latestAnswerByThread.set(threadId, answer);
    }

    const questions: QuestionThread[] = [];
    for (const question of sortNewestFirst(questionEvents)) {
      const directedTo = readOptionalString(question.context?.directed_to);
      if (directedToFilter && directedTo !== directedToFilter) {
        continue;
      }

      const taskId = readOptionalString(question.context?.task_id);
      if (taskIdFilter && taskId !== taskIdFilter) {
        continue;
      }

      const threadId = threadIdForQuestion(question);
      const answer = latestAnswerByThread.get(threadId);
      const status: QuestionStatus = answer ? "answered" : "open";
      if (statusFilter !== "all" && status !== statusFilter) {
        continue;
      }

      questions.push({
        answer,
        directedTo,
        question,
        status,
        taskId,
        threadId,
      });

      if (questions.length >= limit) {
        break;
      }
    }

    return {
      count: questions.length,
      project: projectScope.label,
      questions,
      statusFilter,
    };
  }
}
