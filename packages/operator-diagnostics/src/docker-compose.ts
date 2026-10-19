import { basename, dirname } from "node:path";
import { spawnCapturedCommand } from "./process.ts";

export const DOCKER_COMPOSE_IMAGE =
  "docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48";

export function dockerComposePluginAvailable(
  rootDir: string,
  runCommand: (command: readonly string[], cwd: string) => number | null = (command, cwd) =>
    spawnCapturedCommand(command, { cwd, stdin: "ignore" }).status,
): boolean {
  return runCommand(["docker", "compose", "version"], rootDir) === 0;
}

export function buildDockerComposeArgs(
  rootDir: string,
  composeProjectName: string,
  commandExists: (command: string) => boolean,
  dockerComposeAvailable: boolean,
  args: readonly string[],
): string[] {
  if (dockerComposeAvailable) {
    return ["docker", "compose", "-p", composeProjectName, ...args];
  }
  if (commandExists("docker-compose")) {
    return ["docker-compose", "-p", composeProjectName, ...args];
  }
  const workspaceParent = dirname(rootDir);
  const workspaceName = basename(rootDir);
  return [
    "docker",
    "run",
    "--rm",
    "--entrypoint",
    "/docker-compose",
    "-v",
    "/var/run/docker.sock:/var/run/docker.sock",
    "-v",
    `${workspaceParent}:/workspace`,
    "-w",
    `/workspace/${workspaceName}`,
    DOCKER_COMPOSE_IMAGE,
    "-p",
    composeProjectName,
    ...args,
  ];
}
