import { PRODUCT_HEALTH_DISPLAY_COMMAND } from "../script-surface";
import type { ProductHealthArgs } from "./types.ts";

export function parseProductHealthArgs(argv: readonly string[]): ProductHealthArgs {
  let ciMode = false;
  let runArtifact = false;
  let runLocalEdition = false;
  let runQuick = false;
  let runRelease = false;

  for (const arg of argv) {
    switch (arg) {
      case "--quick":
        runQuick = true;
        break;
      case "--artifact":
        runArtifact = true;
        break;
      case "--local-edition":
        runLocalEdition = true;
        break;
      case "--release":
        runRelease = true;
        break;
      case "--all":
        runQuick = true;
        runArtifact = true;
        runLocalEdition = true;
        runRelease = true;
        break;
      case "--ci":
        ciMode = true;
        break;
      case "--help":
      case "-h":
        printProductHealthUsage();
        process.exit(0);
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  return { ciMode, runArtifact, runLocalEdition, runQuick, runRelease };
}

function printProductHealthUsage(): void {
  console.log(`Usage: ${PRODUCT_HEALTH_DISPLAY_COMMAND} [--quick] [--artifact] [--local-edition] [--release] [--all] [--ci]

Modes:
  --quick          Docs, source, Runtime contract drift, workspace hygiene, and fast tests.
  --artifact       Docker image build plus image smoke checks for shipped service artifacts.
  --local-edition  Verify/prove the current Local Edition bundle when present.
  --release        Delegate release-readiness proofs that are safe for the current workspace.
  --all            Run quick, artifact, local-edition, and release lanes.
  --ci             Treat warnings as failures.

Default: --quick`);
}
