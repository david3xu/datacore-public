import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";

import { MockRuntimeAuth } from "./mock-runtime/auth.ts";
import { createMockRuntimeRequestHandler } from "./mock-runtime/router.ts";
import { MockRuntimeState } from "./mock-runtime/state.ts";
import type {
  CreateAgentInput,
  StartMockRuntimeServerInput,
} from "./mock-runtime/types.ts";

export interface MockRuntimeServer {
  readonly baseUrl: string;
  createAgent(input: CreateAgentInput): Promise<{ readonly token: string }>;
  shutdown(): Promise<void>;
}

class MockRuntimeServerImpl implements MockRuntimeServer {
  readonly baseUrl: string;

  private readonly auth: MockRuntimeAuth;
  private readonly state: MockRuntimeState;
  private readonly server: ReturnType<typeof Bun.serve>;

  constructor(input: StartMockRuntimeServerInput) {
    this.auth = new MockRuntimeAuth(input.httpApiKey);
    this.state = new MockRuntimeState(input);
    this.server = Bun.serve({
      fetch: createMockRuntimeRequestHandler(this.auth, this.state),
      port: input.httpPort,
    });
    // Read the port the server actually BOUND, not the one that was asked for, so
    // callers can pass 0 and let the OS pick a free one. Tests that guessed a
    // random port in a fixed band collided with real local Runtime instances --
    // requests then went to a real Runtime that rejected the mock's token, and the
    // suite failed with 401s that look like an auth regression rather than a port
    // clash.
    this.baseUrl = `http://${LOCAL_LOOPBACK_HOST}:${this.server.port}`;
  }

  async createAgent(input: CreateAgentInput): Promise<{ readonly token: string }> {
    return await this.auth.createAgent(input);
  }

  async shutdown(): Promise<void> {
    await this.server.stop(true);
  }
}

export function startMockRuntimeServer(
  input: StartMockRuntimeServerInput,
): MockRuntimeServer {
  return new MockRuntimeServerImpl(input);
}
