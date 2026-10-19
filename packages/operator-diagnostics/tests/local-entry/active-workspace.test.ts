import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  WORKSPACE_DECLARED_RUNTIME_HOST_PORT_VAR,
} from "../../src/local-entry/active-workspace-constants";
import { discoverActiveWorkspaces } from "../../src/local-entry/active-workspace";
import { extractPublishedHostPorts } from "../../src/local-entry/active-workspace-docker";
import { selectActiveWorkspace } from "../../src/local-entry/active-workspace-selection";
import type { CapturedCommandResult } from "../../src/process.ts";

function makeRunner(responses: Map<string, CapturedCommandResult>) {
  return (cmd: readonly string[]): CapturedCommandResult => {
    const key = cmd.join(" ");
    const response = responses.get(key);
    if (!response) {
      // Default to a "no docker" response for unmatched invocations so tests
      // fail loudly with a clear shape instead of returning empty stdout.
      return {
        exitCode: 127,
        stdout: "",
        stderr: `mock runner: no response registered for: ${key}`,
      };
    }
    return response;
  };
}

function dockerPsCmd(): string {
  return [
    "docker",
    "ps",
    "--format",
    `{{.ID}}\\t{{.Names}}\\t{{.Image}}\\t{{.Ports}}\\t{{.CreatedAt}}\\t{{.Label "com.docker.compose.project"}}`,
  ].join(" ");
}

function makeDockerPsRow(args: {
  id: string;
  name: string;
  image: string;
  ports: string;
  createdAt: string;
  composeProject: string;
}): string {
  return [args.id, args.name, args.image, args.ports, args.createdAt, args.composeProject].join("\t");
}

function writeWorkspace(root: string, dirName: string, declaredHostPort: string | null, runtimeImage?: string): string {
  const dir = join(root, dirName);
  mkdirSync(dir, { recursive: true });
  if (declaredHostPort !== null) {
    writeFileSync(
      join(dir, ".env"),
      `${WORKSPACE_DECLARED_RUNTIME_HOST_PORT_VAR}=${declaredHostPort}\nDATACORE_HOME=/some/path\n${
        runtimeImage ? `DATACORE_RUNTIME_IMAGE=${runtimeImage}\n` : ""
      }`,
      "utf8",
    );
  }
  return dir;
}

describe("extractPublishedHostPorts (helper for parsing docker ps Ports field)", () => {
  test("extracts IPv4 host port mappings", () => {
    expect(extractPublishedHostPorts("0.0.0.0:53123->53123/tcp, [::]:53123->53123/tcp, 43123/tcp")).toEqual(["53123"]);
  });

  test("extracts multiple distinct host ports", () => {
    expect(
      extractPublishedHostPorts("0.0.0.0:5000->5000/tcp, 0.0.0.0:6000->6000/tcp, 7000/tcp"),
    ).toEqual(["5000", "6000"]);
  });

  test("returns empty for exposed-only ports", () => {
    expect(extractPublishedHostPorts("43123/tcp")).toEqual([]);
  });

  test("returns empty for stopped containers (empty ports field)", () => {
    expect(extractPublishedHostPorts("")).toEqual([]);
  });
});

describe("discoverActiveWorkspaces — edge case coverage (per slice-1.5 verdict watchlist)", () => {
  let workspacesRoot = "";

  beforeEach(() => {
    workspacesRoot = mkdtempSync(join(tmpdir(), "active-workspace-test-"));
  });

  afterEach(() => {
    rmSync(workspacesRoot, { recursive: true, force: true });
  });

  // EDGE CASE 1: Docker not running → "no-docker" status, clear diagnostic
  test("edge case 1: docker daemon unreachable returns status=no-docker with diagnostic", () => {
    const runner = makeRunner(
      new Map([
        [
          dockerPsCmd(),
          {
            exitCode: 1,
            stdout: "",
            stderr: "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?",
          },
        ],
      ]),
    );
    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.status).toBe("no-docker");
    expect(result.candidates).toEqual([]);
    expect(result.diagnostic).toMatch(/Docker daemon is not reachable/);
    expect(result.diagnostic).toMatch(/docker daemon running/);
  });

  test("edge case 1 (variant): docker command not found returns status=no-docker", () => {
    const runner = makeRunner(
      new Map([
        [
          dockerPsCmd(),
          { exitCode: 127, stdout: "", stderr: "docker: command not found" },
        ],
      ]),
    );
    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.status).toBe("no-docker");
    expect(result.diagnostic).toMatch(/Docker daemon is not reachable/);
  });

  test("edge case 1 (variant): docker ps non-zero with non-daemon error reports raw exit and stderr", () => {
    const runner = makeRunner(
      new Map([[dockerPsCmd(), { exitCode: 2, stdout: "", stderr: "Error: invalid filter format" }]]),
    );
    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.status).toBe("no-docker");
    expect(result.diagnostic).toMatch(/docker ps failed \(exit 2\)/);
    expect(result.diagnostic).toMatch(/invalid filter format/);
  });

  // EDGE CASE 2: Multiple containers — most-recently-started ordering
  test("edge case 2: two runtime containers, most-recently-started returned first", () => {
    writeWorkspace(workspacesRoot, "workspace-old", "52246");
    writeWorkspace(workspacesRoot, "workspace-new", "53123");
    const stdout = [
      makeDockerPsRow({
        id: "old1",
        name: "old-runtime-1",
        image: "img-old",
        ports: "0.0.0.0:52246->52246/tcp, 43123/tcp",
        createdAt: "2026-05-02 15:22:44 +0800 AWST",
        composeProject: "workspace-old",
      }),
      makeDockerPsRow({
        id: "new1",
        name: "new-runtime-1",
        image: "img-new",
        ports: "0.0.0.0:53123->53123/tcp, 43123/tcp",
        createdAt: "2026-05-06 15:08:24 +0800 AWST",
        composeProject: "workspace-new",
      }),
    ].join("\n") + "\n";
    const runner = makeRunner(new Map([[dockerPsCmd(), { exitCode: 0, stdout, stderr: "" }]]));

    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.status).toBe("ok");
    expect(result.candidates.length).toBe(2);
    // Most-recently-started first
    expect(result.candidates[0].containerName).toBe("new-runtime-1");
    expect(result.candidates[1].containerName).toBe("old-runtime-1");
    expect(result.candidates[0].status).toBe("matched");
    expect(result.candidates[1].status).toBe("matched");
  });

  test("edge case 2 (variant): two CONTAINERS binding the SAME host port — helper returns both, most-recently-started at index 0; not deferred to caller", () => {
    // The host-port collision case docker normally prevents but startup
    // races / stale containers can produce. The helper's policy is
    // documented in discoverActiveWorkspaces' docstring: surface ALL
    // matching containers, sort most-recently-started first, do not silently
    // suppress the older one.
    writeWorkspace(workspacesRoot, "shared-ws", "57000");
    const stdout = [
      makeDockerPsRow({
        id: "stale",
        name: "stale-runtime-1",
        image: "img-stale",
        ports: "0.0.0.0:57000->57000/tcp",
        createdAt: "2026-05-01 09:00:00 +0800 AWST",
        composeProject: "shared-ws",
      }),
      makeDockerPsRow({
        id: "fresh",
        name: "fresh-runtime-1",
        image: "img-fresh",
        ports: "0.0.0.0:57000->57000/tcp",
        createdAt: "2026-05-10 12:00:00 +0800 AWST",
        composeProject: "shared-ws",
      }),
    ].join("\n") + "\n";
    const runner = makeRunner(new Map([[dockerPsCmd(), { exitCode: 0, stdout, stderr: "" }]]));

    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.status).toBe("ok");
    expect(result.candidates.length).toBe(2);
    // Helper-decided ordering: most-recently-started at index 0.
    expect(result.candidates[0].containerName).toBe("fresh-runtime-1");
    expect(result.candidates[1].containerName).toBe("stale-runtime-1");
    // Both bind the same host port — explicitly surfaced, not collapsed.
    expect(result.candidates[0].hostPort).toBe("57000");
    expect(result.candidates[1].hostPort).toBe("57000");
    // Both port-match the same workspace — stale duplicate surfaced, not hidden.
    expect(result.candidates[0].portMatchedWorkspace).toBe("shared-ws");
    expect(result.candidates[1].portMatchedWorkspace).toBe("shared-ws");
  });

  test("edge case 2 (variant): two workspaces declare the same port — compose-label breaks the tie, no silent first-wins", () => {
    writeWorkspace(workspacesRoot, "alpha", "55000");
    writeWorkspace(workspacesRoot, "beta", "55000");
    const stdout = makeDockerPsRow({
      id: "x",
      name: "x-runtime-1",
      image: "img",
      ports: "0.0.0.0:55000->55000/tcp",
      createdAt: "2026-05-10 10:00:00 +0800 AWST",
      composeProject: "beta",
    }) + "\n";
    const runner = makeRunner(new Map([[dockerPsCmd(), { exitCode: 0, stdout, stderr: "" }]]));

    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.status).toBe("ok");
    expect(result.candidates[0].portMatchedWorkspace).toBe("beta"); // not silent alphabetical alpha
    expect(result.candidates[0].status).toBe("matched");
  });

  test("edge case 2 (variant): two workspaces declare the same port and no compose-label tie-break — image match breaks the tie", () => {
    writeWorkspace(workspacesRoot, "zeta", "55000", "old-img");
    writeWorkspace(workspacesRoot, "alpha", "55000", "img");
    const stdout = makeDockerPsRow({
      id: "x",
      name: "x-runtime-1",
      image: "img",
      ports: "0.0.0.0:55000->55000/tcp",
      createdAt: "2026-05-10 10:00:00 +0800 AWST",
      composeProject: "",
    }) + "\n";
    const runner = makeRunner(new Map([[dockerPsCmd(), { exitCode: 0, stdout, stderr: "" }]]));

    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.candidates[0].portMatchedWorkspace).toBe("alpha");
    expect(result.candidates[0].status).toBe("matched-port-only");
  });

  test("edge case 2 (variant): two workspaces declare the same port and no unique tie-break — selection fails fast", () => {
    writeWorkspace(workspacesRoot, "zeta", "55000");
    writeWorkspace(workspacesRoot, "alpha", "55000");
    const stdout = makeDockerPsRow({
      id: "x",
      name: "x-runtime-1",
      image: "img",
      ports: "0.0.0.0:55000->55000/tcp",
      createdAt: "2026-05-10 10:00:00 +0800 AWST",
      composeProject: "",
    }) + "\n";
    const runner = makeRunner(new Map([[dockerPsCmd(), { exitCode: 0, stdout, stderr: "" }]]));

    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.candidates[0].portMatchedWorkspace).toBeNull();
    expect(result.candidates[0].ambiguousPortMatchedWorkspaces).toEqual(["alpha", "zeta"]);
    expect(() => selectActiveWorkspace(result)).toThrow(/multiple workspace \.env files declare that port/);
  });

  // EDGE CASE 3: Workspace .env unreadable
  test("edge case 3: workspace .env unreadable is recorded; scan continues for other workspaces", () => {
    writeWorkspace(workspacesRoot, "good-ws", "60000");
    const badDir = join(workspacesRoot, "bad-ws");
    mkdirSync(badDir, { recursive: true });
    const badEnv = join(badDir, ".env");
    writeFileSync(badEnv, "unreadable", "utf8");
    chmodSync(badEnv, 0o000);

    const stdout = makeDockerPsRow({
      id: "y",
      name: "y-runtime-1",
      image: "img",
      ports: "0.0.0.0:60000->60000/tcp",
      createdAt: "2026-05-10 10:00:00 +0800 AWST",
      composeProject: "good-ws",
    }) + "\n";
    const runner = makeRunner(new Map([[dockerPsCmd(), { exitCode: 0, stdout, stderr: "" }]]));

    try {
      const result = discoverActiveWorkspaces({ workspacesRoot, runner });
      expect(result.status).toBe("ok");
      expect(result.candidates[0].portMatchedWorkspace).toBe("good-ws");
      expect(result.unreadableWorkspaces.length).toBe(1);
      expect(result.unreadableWorkspaces[0].path).toBe(badEnv);
      expect(result.unreadableWorkspaces[0].reason.length).toBeGreaterThan(0);
    } finally {
      // Restore so afterEach rm can remove it
      chmodSync(badEnv, 0o644);
    }
  });

  // EDGE CASE 4: No matching workspace at all → unmatched-orphan, distinguishable from no-running-runtime
  test("edge case 4: container exists but no workspace .env declares its host port → unmatched-orphan candidate, status=ok", () => {
    writeWorkspace(workspacesRoot, "different-ws", "11111");
    const stdout = makeDockerPsRow({
      id: "z",
      name: "z-runtime-1",
      image: "img",
      ports: "0.0.0.0:59999->59999/tcp",
      createdAt: "2026-05-10 10:00:00 +0800 AWST",
      composeProject: "ghost-project",
    }) + "\n";
    const runner = makeRunner(new Map([[dockerPsCmd(), { exitCode: 0, stdout, stderr: "" }]]));

    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.status).toBe("ok"); // not no-running-runtime
    expect(result.candidates.length).toBe(1);
    expect(result.candidates[0].status).toBe("unmatched-orphan");
    expect(result.candidates[0].portMatchedWorkspace).toBeNull();
    expect(result.candidates[0].composeLabelMatchedWorkspace).toBeNull();
  });

  test("edge case 4 (variant): no docker rows at all → no-running-runtime (distinguishable from unmatched-orphan)", () => {
    writeWorkspace(workspacesRoot, "any-ws", "55555");
    const runner = makeRunner(new Map([[dockerPsCmd(), { exitCode: 0, stdout: "", stderr: "" }]]));

    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.status).toBe("no-running-runtime");
    expect(result.candidates).toEqual([]);
  });

  // EDGE CASE 5: Container exists but stopped (no published ports) → filtered, becomes no-running-runtime
  test("edge case 5: container row with only exposed (not published) ports is filtered out", () => {
    writeWorkspace(workspacesRoot, "ws", "55555");
    const stdout = makeDockerPsRow({
      id: "stopped",
      name: "stopped-runtime-1",
      image: "img",
      ports: "43123/tcp",
      createdAt: "2026-05-10 10:00:00 +0800 AWST",
      composeProject: "ws",
    }) + "\n";
    const runner = makeRunner(new Map([[dockerPsCmd(), { exitCode: 0, stdout, stderr: "" }]]));

    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.status).toBe("no-running-runtime");
    expect(result.diagnostic).toMatch(/Runtime containers exist but none have published host ports/);
  });

  // Non-edge happy path
  test("happy path: single runtime container with port match and matching compose-project label → matched", () => {
    writeWorkspace(workspacesRoot, "datacore-local", "53123");
    const stdout = makeDockerPsRow({
      id: "h",
      name: "datacore-local-runtime-1",
      image: "img-current",
      ports: "0.0.0.0:53123->53123/tcp, [::]:53123->53123/tcp, 43123/tcp",
      createdAt: "2026-05-10 10:00:00 +0800 AWST",
      composeProject: "datacore-local",
    }) + "\n";
    const runner = makeRunner(new Map([[dockerPsCmd(), { exitCode: 0, stdout, stderr: "" }]]));

    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.status).toBe("ok");
    expect(result.candidates.length).toBe(1);
    expect(result.candidates[0]).toEqual({
      containerName: "datacore-local-runtime-1",
      composeProject: "datacore-local",
      hostPort: "53123",
      imageId: "img-current",
      portMatchedWorkspace: "datacore-local",
      ambiguousPortMatchedWorkspaces: [],
      composeLabelMatchedWorkspace: "datacore-local",
      status: "matched",
    });

    expect(selectActiveWorkspace(result)).toEqual({
      selectedWorkspace: "datacore-local",
      runtimeContainerName: "datacore-local-runtime-1",
      runtimeImageId: "img-current",
      hostPort: "53123",
      composeProject: "datacore-local",
      workspacesRoot,
      workspaceDir: join(workspacesRoot, "datacore-local"),
      generatedDir: join(workspacesRoot, "datacore-local", "generated"),
      tokenEnvPath: join(workspacesRoot, "datacore-local", "generated", "client-tokens.env"),
      runtimeBaseUrl: "http://127.0.0.1:53123",
      runtimeMcpUrl: "http://127.0.0.1:53123/mcp",
      runtimeReadyUrl: "http://127.0.0.1:53123/ready",
    });
  });

  test("matched-disagreement: port matches one workspace, compose-label points at a different existing workspace", () => {
    writeWorkspace(workspacesRoot, "current-ws", "53123");
    writeWorkspace(workspacesRoot, "stale-ws", "60000");
    const stdout = makeDockerPsRow({
      id: "d",
      name: "d-runtime-1",
      image: "img",
      ports: "0.0.0.0:53123->53123/tcp",
      createdAt: "2026-05-10 10:00:00 +0800 AWST",
      composeProject: "stale-ws",
    }) + "\n";
    const runner = makeRunner(new Map([[dockerPsCmd(), { exitCode: 0, stdout, stderr: "" }]]));

    const result = discoverActiveWorkspaces({ workspacesRoot, runner });
    expect(result.candidates[0].status).toBe("matched-disagreement");
    expect(result.candidates[0].portMatchedWorkspace).toBe("current-ws");
    expect(result.candidates[0].composeLabelMatchedWorkspace).toBe("stale-ws");
  });

  test("workspaces root absent → not an error; scan returns no entries and any container is unmatched-orphan", () => {
    const missingRoot = join(workspacesRoot, "nope-not-here");
    const stdout = makeDockerPsRow({
      id: "o",
      name: "o-runtime-1",
      image: "img",
      ports: "0.0.0.0:42424->42424/tcp",
      createdAt: "2026-05-10 10:00:00 +0800 AWST",
      composeProject: "anything",
    }) + "\n";
    const runner = makeRunner(new Map([[dockerPsCmd(), { exitCode: 0, stdout, stderr: "" }]]));

    const result = discoverActiveWorkspaces({ workspacesRoot: missingRoot, runner });
    expect(result.status).toBe("ok");
    expect(result.candidates[0].status).toBe("unmatched-orphan");
    expect(result.unreadableWorkspaces).toEqual([]);
  });
});
