import { join } from "node:path";
import { recordReadinessEvent } from "../product-readiness/events.ts";
import { replaceUnsafeFilenameCharacters } from "../strings.ts";
import type {
  GateEvent,
  ProductHealthDependencies,
  ProductHealthGate,
} from "./types.ts";

export async function runGate(
  gate: ProductHealthGate,
  rootDir: string,
  artifactDir: string,
  eventsPath: string,
  events: GateEvent[],
  deps: ProductHealthDependencies,
): Promise<void> {
  const logPath = join(artifactDir, `${replaceUnsafeFilenameCharacters(gate.gate)}.log`);
  deps.log(`▶ ${gate.gate}`);
  const passed = await deps.runCommand({ command: gate.command, logPath, rootDir });
  if (passed) {
    deps.log("  ok");
  } else {
    deps.log(`  ${gate.severity} (see ${logPath})`);
  }
  const event: GateEvent = {
    command: gate.command,
    gate: gate.gate,
    log: logPath,
    message: passed ? "passed" : "failed",
    severity: gate.severity,
    status: passed ? "pass" : "fail",
  };
  recordReadinessEvent(eventsPath, event, events);
}
