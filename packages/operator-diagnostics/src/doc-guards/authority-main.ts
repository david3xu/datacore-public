import { resolve } from "node:path";
import { checkActiveDocCuration } from "./authority-curation";
import { checkKeyDocs } from "./authority-current";
import { checkMachineSpecificPaths } from "./authority-paths";
import { keyDocs } from "./authority-policy";

export function checkAuthorityDocs(root = process.cwd()): string[] {
  const resolvedRoot = resolve(root);
  return [
    ...checkKeyDocs(resolvedRoot),
    ...checkMachineSpecificPaths(resolvedRoot),
    ...checkActiveDocCuration(resolvedRoot),
  ];
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const root = argv[0] ?? process.cwd();
  const errors = checkAuthorityDocs(root);
  if (errors.length > 0) {
    console.error("check-docs: FAILED");
    for (const error of errors) console.error(` - ${error}`);
    return 1;
  }
  console.log("check-docs: OK");
  for (const rel of keyDocs) console.log(` - ${rel}`);
  return 0;
}
