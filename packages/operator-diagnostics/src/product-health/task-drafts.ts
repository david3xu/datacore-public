import { existsSync } from "node:fs";
import { readJsonObjectOrThrow } from "../json.ts";
import { PRODUCT_HEALTH_DISPLAY_COMMAND, PRODUCT_HEALTH_SCRIPT_PATH } from "../script-surface";
import {
  createTaskDrafts as createReadinessTaskDrafts,
  writeTaskDraftFiles,
  type TaskDraftProfile,
} from "../product-readiness/task-drafts.ts";
import { readReadinessEvents } from "../product-readiness/events.ts";
import { stringOrEmpty } from "../strings.ts";
import {
  type TaskDraftArgs,
} from "./types.ts";

const productHealthTaskDraftProfile: TaskDraftProfile = {
  acceptanceCriteria: (event) => [
    `\`${stringOrEmpty(event.command)}\` passes locally from the platform root.`,
    `\`${PRODUCT_HEALTH_DISPLAY_COMMAND} --quick --ci\` passes when this gate is part of the quick lane, or the matching product-health lane passes.`,
    "The failure log is either resolved or replaced by a more specific follow-up task.",
  ],
  emptyMessage: "No failed product-health gates were found.",
  evidence: (event) => ({
    command: stringOrEmpty(event.command),
    log: stringOrEmpty(event.log),
    message: stringOrEmpty(event.message),
    source: PRODUCT_HEALTH_SCRIPT_PATH,
  }),
  idPrefix: "DCP-PH2",
  summary: (_event, gate, severity) => `Product-health gate \`${gate}\` failed with severity \`${severity}\`.`,
  title: (gate) => `Fix product-health gate: ${gate}`,
  verdictLabel: "Product Health",
};

export function createTaskDrafts(args: TaskDraftArgs): { readonly draftCount: number } {
  const events = existsSync(args.events) ? readReadinessEvents(args.events) : [];
  const summary = existsSync(args.summary)
    ? readJsonObjectOrThrow(args.summary, `${args.summary}: expected JSON object`)
    : { counts: {}, failures: [], verdict: "unknown" };
  const drafts = createReadinessTaskDrafts(events, productHealthTaskDraftProfile);

  writeTaskDraftFiles({
    jsonPath: args.jsonOut,
    markdownPath: args.markdownOut,
    profile: productHealthTaskDraftProfile,
    summary,
    tasks: drafts,
  });

  return { draftCount: drafts.length };
}
