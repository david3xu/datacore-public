import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inventory } from "./data";
import { markdownTable } from "./render";

export function writeOutputs(outDir: string): void {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "script-boundary-inventory.json"), `${JSON.stringify({ scripts: inventory }, null, 2)}\n`, "utf8");
  writeFileSync(join(outDir, "script-boundary-inventory.md"), markdownTable(), "utf8");
}
