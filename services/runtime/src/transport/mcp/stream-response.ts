export const MCP_STREAM_KEEPALIVE_MS = 15_000;
const TEXT_ENCODER = new TextEncoder();

function encodeSseComment(message: string): Uint8Array {
  return TEXT_ENCODER.encode(`: ${message}\n\n`);
}

export function handleMcpStreamRequest(request: Request): Response {
  let keepaliveTimer: Timer | undefined;
  let closed = false;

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
        controller.close();
      };

      controller.enqueue(encodeSseComment("connected"));
      keepaliveTimer = setInterval(() => {
        controller.enqueue(encodeSseComment("keepalive"));
      }, MCP_STREAM_KEEPALIVE_MS);

      request.signal.addEventListener("abort", closeStream, { once: true });
    },
    cancel() {
      if (keepaliveTimer) {
        clearInterval(keepaliveTimer);
        keepaliveTimer = undefined;
      }
      closed = true;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "cache-control": "no-cache",
      "content-type": "text/event-stream; charset=utf-8",
      connection: "keep-alive",
    },
  });
}
