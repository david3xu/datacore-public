import { join } from "node:path";
import { inventory } from "./data";
import { checkActivePythonUsage, rootScriptFiles, scriptsTypeScriptFiles } from "./files";
import { writeOutputs } from "./outputs";
import { rootDir } from "../shared/paths";

export function main(argv: readonly string[]): number {
  const outIndex = argv.indexOf("--out-dir");
  const outDir = outIndex >= 0 ? argv[outIndex + 1] : join(rootDir, ".tmp", "script-boundaries");
  const check = argv.includes("--check");
  if (!outDir || outDir.startsWith("--")) {
    console.error("--out-dir requires a value");
    return 2;
  }

  const actual = rootScriptFiles();
  const expected = Object.keys(inventory).sort();
  const missing = expected.filter((name) => !actual.includes(name));
  const unclassified = actual.filter((name) => !expected.includes(name));
  const scriptTypeScriptFiles = scriptsTypeScriptFiles();
  const activePythonFindings = checkActivePythonUsage();
  writeOutputs(outDir);

  if (missing.length || unclassified.length || scriptTypeScriptFiles.length || activePythonFindings.length) {
    console.error("Script boundary inventory drift detected.");
    if (missing.length) console.error(`Missing files classified in inventory: ${missing.join(", ")}`);
    if (unclassified.length) console.error(`Unclassified root script files: ${unclassified.join(", ")}`);
    if (scriptTypeScriptFiles.length) {
      console.error(`TypeScript implementation files are not allowed under scripts/: ${scriptTypeScriptFiles.join(", ")}`);
    }
    if (activePythonFindings.length) {
      console.error("Active scripts/proofs must not use Python:");
      for (const finding of activePythonFindings) {
        console.error(` - ${finding.path}:${finding.line} ${finding.reason}: ${finding.snippet}`);
      }
    }
    return 1;
  }

  if (check) {
    console.log(`Script boundary inventory: ok (${actual.length} root script files classified).`);
  } else {
    console.log(join(outDir, "script-boundary-inventory.md"));
  }
  return 0;
}
