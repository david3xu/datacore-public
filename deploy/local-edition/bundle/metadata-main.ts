import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { parseArgs } from "./args";
import { replaceBundleVersionTokens } from "./tokens";
import { readComponentVersions, shellVersionLine } from "./versions";

function usage(): string {
  return [
    "Usage:",
    "  metadata.ts versions --runtime-package <path> --coordinator-package <path> --gateway-package <path>",
    "  metadata.ts replace-tokens --bundle-dir <path> --runtime-version <version> --coordinator-version <version> --gateway-version <version>",
  ].join("\n");
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const [command, ...rest] = argv;
  try {
    if (command === "versions") {
      const values = parseArgs(rest);
      const versions = readComponentVersions({
        runtimePackage: values["--runtime-package"],
        coordinatorPackage: values["--coordinator-package"],
        gatewayPackage: values["--gateway-package"],
      });
      console.log(shellVersionLine(versions));
      return 0;
    }
    if (command === "replace-tokens") {
      const values = parseArgs(rest);
      replaceBundleVersionTokens({
        bundleDir: values["--bundle-dir"],
        versions: {
          runtime: values["--runtime-version"],
          coordinator: values["--coordinator-version"],
          gateway: values["--gateway-version"],
        },
      });
      return 0;
    }
    console.error(usage());
    return 2;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}
