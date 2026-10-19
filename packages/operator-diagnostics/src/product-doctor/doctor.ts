import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./constants";
import { writeJson, type JsonObject } from "../json.ts";
import { safeSlug } from "../strings.ts";
import { utcNow } from "../time.ts";
import { probeHttpEndpoint } from "../http/probes.ts";
import { PRODUCT_READINESS_ARTIFACT_FILES } from "../product-readiness/artifacts.ts";
import { relativeToRoot, runCommandToLog } from "./utils";
import {
  recordReadinessEvent,
  summarizeReadinessEvents,
  type ReadinessEventRecord,
  type ProductReadinessSummary,
  type ProductReadinessSeverity,
} from "../product-readiness/events.ts";

export type DoctorEvent = ReadinessEventRecord & {
  readonly timestamp: string;
};

export type DoctorSummary = ProductReadinessSummary<DoctorEvent> & JsonObject & { readonly generated_at: string };

export class Doctor {
  readonly logsDir: string;
  readonly eventsPath: string;
  readonly events: DoctorEvent[] = [];

  constructor(readonly outDir: string, readonly ci: boolean) {
    this.logsDir = join(outDir, "logs");
    this.eventsPath = join(outDir, PRODUCT_READINESS_ARTIFACT_FILES.events);
    mkdirSync(this.logsDir, { recursive: true });
    writeFileSync(this.eventsPath, "", "utf8");
  }

  record(gate: string, status: "pass" | "fail", severity: ProductReadinessSeverity, message: string, extra: JsonObject = {}): void {
    const event: DoctorEvent = { ...extra, gate, status, severity, message, timestamp: utcNow() };
    recordReadinessEvent(this.eventsPath, event, this.events);
  }

  commandGate(gate: string, command: readonly string[], severity: ProductReadinessSeverity = "blocked"): number {
    const logPath = join(this.logsDir, `${safeSlug(gate)}.log`);
    const code = runCommandToLog(command, ROOT, logPath);
    this.record(gate, code === 0 ? "pass" : "fail", severity, code === 0 ? "passed" : `failed with exit code ${code}`, {
      command: command.join(" "),
      log: relativeToRoot(logPath),
      exit_code: code,
    });
    return code;
  }

  async httpGate(gate: string, url: string, severity: ProductReadinessSeverity): Promise<void> {
    const payload = await probeHttpEndpoint(url, { timeoutMs: 5000 });
    const path = join(this.outDir, `${safeSlug(gate)}.json`);
    writeJson(path, payload);
    this.record(
      gate,
      payload.ok ? "pass" : "fail",
      severity,
      payload.ok ? "ready endpoint responded" : "ready endpoint did not respond cleanly",
      {
        url,
        evidence: relativeToRoot(path),
      },
    );
  }

  writeSummary(): DoctorSummary {
    const summaryBase = summarizeReadinessEvents(this.events, this.ci);
    const summary: DoctorSummary = {
      ...summaryBase,
      generated_at: utcNow(),
    };
    writeJson(join(this.outDir, PRODUCT_READINESS_ARTIFACT_FILES.summary), summary);
    return summary;
  }
}
