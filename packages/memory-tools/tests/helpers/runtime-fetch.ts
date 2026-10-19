export interface RuntimeFetchCall {
  readonly body: unknown;
  readonly request: Request;
}

export type RuntimeFetchHandler = (call: RuntimeFetchCall) => Response | Promise<Response>;

export interface RuntimeFetchStub {
  readonly calls: RuntimeFetchCall[];
  readonly url: string;
  restore(): void;
}

export function stubRuntimeFetch(handler: RuntimeFetchHandler): RuntimeFetchStub {
  const originalFetch = globalThis.fetch;
  const calls: RuntimeFetchCall[] = [];
  let restored = false;

  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const body = request.method === "GET" ? undefined : await request.clone().json();
    calls.push({ body, request });
    return handler({ body, request });
  };

  return {
    calls,
    url: "http://runtime.test/mcp",
    restore() {
      if (restored) return;
      globalThis.fetch = originalFetch;
      restored = true;
    },
  };
}
