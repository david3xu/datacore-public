// The pid file is the only durable handle operators and start.ts have on the
// running bridge. createBridgeServer used to stamp it before binding the port,
// so a bridge that lost the port race overwrote a healthy instance's pid with
// its own and then exited. The file pointed at a corpse while the real bridge
// kept serving and /health kept answering, so a failed restart was
// indistinguishable from a successful one.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defaultConfig } from "../src/config/bridge";
import { createBridgeServer } from "../src/bridge";

// The occupying server must bind the SAME interface the bridge will, or both
// binds succeed (127.0.0.1 and 0.0.0.0 do not collide) and the test proves
// nothing.
const TEST_BIND = "127.0.0.1";

const cleanup: (() => void)[] = [];
afterEach(() => { for (const fn of cleanup.splice(0)) fn(); });

function testConfig(port: number): typeof defaultConfig {
  const stateDir = mkdtempSync(join(tmpdir(), "bridge-pidfile-"));
  cleanup.push(() => rmSync(stateDir, { force: true, recursive: true }));
  return {
    ...defaultConfig,
    bind: TEST_BIND,
    bridgeToken: "test-token",
    logDir: join(stateDir, "runs"),
    pidFile: join(stateDir, "host-worker-bridge.pid"),
    port,
    presencePath: join(stateDir, "worker-presence.json"),
    stateDir,
  };
}

// Bun types server.port as optional (a unix-socket server has none); a TCP
// server bound to port 0 always gets one, so its absence is a test bug.
function boundPort(server: { readonly port?: number }): number {
  if (server.port === undefined) throw new Error("test server has no TCP port");
  return server.port;
}

describe("bridge pid file is claimed only after the port is bound", () => {
  test("leaves a running instance's pid file untouched when the port is taken", () => {
    const occupied = Bun.serve({ fetch: () => new Response("busy"), hostname: TEST_BIND, port: 0 });
    cleanup.push(() => occupied.stop(true));

    const config = testConfig(boundPort(occupied));
    // Stand in for the healthy instance that already owns this port.
    const livePid = "424242\n";
    mkdirSync(config.stateDir, { recursive: true });
    writeFileSync(config.pidFile, livePid, "utf8");

    expect(() => createBridgeServer(config)).toThrow();
    expect(readFileSync(config.pidFile, "utf8")).toBe(livePid);
    expect(readFileSync(config.pidFile, "utf8")).not.toContain(String(process.pid));
  });

  test("does not create a pid file at all when the bind fails", () => {
    const occupied = Bun.serve({ fetch: () => new Response("busy"), hostname: TEST_BIND, port: 0 });
    cleanup.push(() => occupied.stop(true));

    const config = testConfig(boundPort(occupied));
    expect(() => createBridgeServer(config)).toThrow();
    expect(existsSync(config.pidFile)).toBe(false);
  });

  test("claims the pid file once the bind succeeds", () => {
    const config = testConfig(0);
    const server = createBridgeServer(config);
    cleanup.push(() => server.stop(true));

    expect(readFileSync(config.pidFile, "utf8").trim()).toBe(String(process.pid));
  });
});
