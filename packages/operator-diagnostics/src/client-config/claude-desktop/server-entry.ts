import { resolve } from "node:path";

import { expandHomePath as expandHome } from "@datacore/workspace-tooling/paths";

export function datacoreServerEntry(bridgeScript: string): Record<string, string> {
  return { command: resolve(expandHome(bridgeScript)) };
}
