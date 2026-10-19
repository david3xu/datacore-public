import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { arrayOrEmpty } from "@datacore/workspace-tooling/json";
import type { GraphsService } from "./service.js";

const DEFAULT_GRAPH_STREAM_POLL_INTERVAL_MS = 1000;
const DEFAULT_GRAPH_STREAM_KEEPALIVE_MS = 15000;
const TEXT_ENCODER = new TextEncoder();

interface GraphStreamInput {
  readonly limit?: number;
  readonly offset?: number;
  readonly project?: string;
  readonly since?: string;
  readonly source?: string;
  readonly type?: string;
  readonly until?: string;
}

interface GraphStreamOptions {
  readonly keepaliveMs?: number;
  readonly pollIntervalMs?: number;
}

function encodeSseComment(message: string): Uint8Array {
  return TEXT_ENCODER.encode(`: ${message}\n\n`);
}

function encodeSseEvent(name: string, payload: unknown): Uint8Array {
  return TEXT_ENCODER.encode(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function readOffset(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readBoolean(value: unknown): boolean {
  return value === true;
}

export function createProjectGraphStreamResponse(
  request: Request,
  graphsService: GraphsService,
  input: GraphStreamInput,
  options: GraphStreamOptions = {},
): Response {
  const keepaliveMs = options.keepaliveMs ?? DEFAULT_GRAPH_STREAM_KEEPALIVE_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_GRAPH_STREAM_POLL_INTERVAL_MS;

  let keepaliveTimer: Timer | undefined;
  let pollTimer: Timer | undefined;
  let closed = false;
  let currentOffset = input.offset ?? 0;
  let inFlight = false;
  let pending = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const closeStream = (): void => {
        if (closed) {
          return;
        }
        closed = true;
        if (keepaliveTimer) {
          clearInterval(keepaliveTimer);
          keepaliveTimer = undefined;
        }
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = undefined;
        }
        controller.close();
      };

      const failStream = (error: unknown): void => {
        if (closed) {
          return;
        }
        controller.enqueue(encodeSseEvent("graph_error", {
          message: errorMessage(error),
        }));
        closeStream();
      };

      const pump = async (): Promise<void> => {
        if (closed) {
          return;
        }
        if (inFlight) {
          pending = true;
          return;
        }

        inFlight = true;
        try {
          do {
            pending = false;
            const batch = await graphsService.getProjectGraphHistory({
              ...input,
              offset: currentOffset,
            });
            const events = arrayOrEmpty((batch as Record<string, unknown>).events);
            const nextOffset = readOffset((batch as Record<string, unknown>).next_offset, currentOffset);
            const hasMore = readBoolean((batch as Record<string, unknown>).has_more);

            if (events.length > 0) {
              controller.enqueue(encodeSseEvent("graph_batch", batch));
            }

            currentOffset = nextOffset;
            pending = pending || hasMore;
          } while (pending && !closed);
        } catch (error) {
          failStream(error);
        } finally {
          inFlight = false;
        }
      };

      controller.enqueue(encodeSseComment("connected"));
      controller.enqueue(encodeSseEvent("graph_stream_open", {
        front_door_action: "open_project_graph_stream",
        graph_stream_poll_interval_ms: pollIntervalMs,
        history_limit: input.limit ?? 100,
        project: input.project ?? "*",
        replay_offset: currentOffset,
        since: input.since ?? null,
        source: input.source ?? null,
        type: input.type ?? null,
        until: input.until ?? null,
      }));

      void pump();
      keepaliveTimer = setInterval(() => {
        controller.enqueue(encodeSseComment("keepalive"));
      }, keepaliveMs);
      pollTimer = setInterval(() => {
        void pump();
      }, pollIntervalMs);
      request.signal.addEventListener("abort", closeStream, { once: true });
    },
    cancel() {
      closed = true;
      if (keepaliveTimer) {
        clearInterval(keepaliveTimer);
        keepaliveTimer = undefined;
      }
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = undefined;
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "cache-control": "no-cache",
      connection: "keep-alive",
      "content-type": "text/event-stream; charset=utf-8",
    },
  });
}
