import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "./args";
import { validateHumanAiTeamFlow } from "./validate";

export interface RunOptions {
  readonly artifactDir: string;
  readonly frontDoorArtifactDir: string;
  readonly platformRoot: string;
  readonly runFrontDoorProof: boolean;
}

export interface CommandRunner {
  run(command: readonly string[]): number;
}

const usage = `Usage: proof.ts <run|validate> [options]

Commands:
  run       Run the front-door proof, then validate the human-to-AI-team flow.
  validate  Validate existing front-door proof artifacts.

Run options:
  --skip-front-door-proof   Reuse an existing .tmp/front-door-proof/summary.json.
  --output-dir <path>       Override output directory. Default: .tmp/human-to-ai-team-flow
  --help                    Show this help text.

Validate options:
  --front-door-summary <path>
  --summary <path>`;

function defaultPlatformRoot(): string {
  return resolve(import.meta.dir, "../../..");
}

function resolvePath(path: string): string {
  if (path === "~") {
    return process.env.HOME ?? path;
  }
  if (path.startsWith("~/")) {
    const home = process.env.HOME;
    if (!home) {
      throw new Error("Cannot resolve ~ because HOME is not set.");
    }
    return resolve(home, path.slice(2));
  }
  return resolve(path);
}

export function parseRunOptions(
  argv: readonly string[],
  env: Record<string, string | undefined> = process.env,
): RunOptions {
  const platformRoot = defaultPlatformRoot();
  let artifactDir = env.DATACORE_HUMAN_AI_TEAM_FLOW_ARTIFACT_DIR ?? `${platformRoot}/.tmp/human-to-ai-team-flow`;
  let frontDoorArtifactDir = env.DATACORE_FRONT_DOOR_PROOF_ARTIFACT_DIR ?? `${platformRoot}/.tmp/front-door-proof`;
  let runFrontDoorProof = true;

  for (let index = 0; index < argv.length;) {
    const arg = argv[index];
    switch (arg) {
      case "--skip-front-door-proof":
        runFrontDoorProof = false;
        index += 1;
        break;
      case "--output-dir": {
        const value = argv[index + 1];
        if (!value) {
          throw new Error("--output-dir requires a value");
        }
        artifactDir = value;
        index += 2;
        break;
      }
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    artifactDir: resolvePath(artifactDir),
    frontDoorArtifactDir: resolvePath(frontDoorArtifactDir),
    platformRoot,
    runFrontDoorProof,
  };
}

export function runHumanAiTeamFlow(
  options: RunOptions,
  runner: CommandRunner = {
    run(command) {
      const [cmd, ...args] = command;
      const result = Bun.spawnSync([cmd, ...args], {
        stderr: "inherit",
        stdout: "inherit",
      });
      return result.exitCode;
    },
  },
): ReturnType<typeof validateHumanAiTeamFlow> {
  mkdirSync(options.artifactDir, { recursive: true });

  const frontDoorSummary = `${options.frontDoorArtifactDir}/summary.json`;
  if (options.runFrontDoorProof) {
    // front-door/run.sh now requires an explicit --target (local|hosted,
    // no default) since it gained a hosted mode via C3. human-ai-team-flow
    // bringing up its own stack through here is inherently the local
    // path -- a hosted run supplies its own pre-built summary.json via
    // --skip-front-door-proof instead of reaching this branch at all.
    const status = runner.run(["bash", `${options.platformRoot}/proofs/front-door/run.sh`, "--target", "local"]);
    if (status !== 0) {
      throw new Error(`front-door proof failed with exit code ${status}`);
    }
  } else if (!existsSync(frontDoorSummary)) {
    throw new Error(`Missing ${frontDoorSummary}. Run without --skip-front-door-proof first.`);
  }

  return validateHumanAiTeamFlow({
    frontDoorSummaryPath: frontDoorSummary,
    summaryPath: `${options.artifactDir}/summary.json`,
  });
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const [command, ...rest] = argv;
  try {
    if (command === "run") {
      if (rest.includes("--help")) {
        console.log(usage);
        return 0;
      }
      console.log(JSON.stringify(runHumanAiTeamFlow(parseRunOptions(rest)), null, 2));
      return 0;
    }
    if (command === "validate") {
      const values = parseArgs(rest);
      console.log(JSON.stringify(validateHumanAiTeamFlow({ frontDoorSummaryPath: values["--front-door-summary"], summaryPath: values["--summary"] }), null, 2));
      return 0;
    }
    console.error(usage);
    return 2;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
