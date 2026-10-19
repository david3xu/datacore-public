import { arrayOrEmpty, jsonObjectOrEmpty, type JsonObject } from "../../json.ts";

export function observationMarkdown(observation: JsonObject): string {
  const candidate = jsonObjectOrEmpty(observation.candidate_runtime);
  const candidateBody = jsonObjectOrEmpty(candidate.body);
  const old = jsonObjectOrEmpty(observation.old_live_git_state);
  const audit = jsonObjectOrEmpty(observation.cutover_audit_summary);
  const events = arrayOrEmpty(observation.datacore_probe_events);
  const lines = [
    "# DCP-READY1 Parallel Observation",
    "",
    "Last updated: 2026-05-01",
    "",
    "## Purpose",
    "",
    "This record captures the current parallel-run observation state for",
    "`DCP-READY1-2`: `datacore` as candidate primary and the old live",
    "surface as rollback standby.",
    "",
    "## Observation Window",
    "",
    `- Captured at: \`${observation.captured_at}\``,
    `- Candidate Runtime ready URL: \`${candidate.url}\``,
    `- Candidate Runtime ready: \`${candidate.ok}\``,
    `- Candidate Runtime event count: \`${candidateBody.event_count}\``,
    `- Candidate Runtime version: \`${candidateBody.version}\``,
    "",
    "## Client Cutover Audit",
    "",
    `- Audit status: \`${audit.status}\``,
    `- Expected URL: \`${audit.expected_url}\``,
    `- Ready clients: \`${arrayOrEmpty(audit.ready_clients).join(", ")}\``,
    `- Blocked clients: \`${arrayOrEmpty(audit.blocked_clients).join(", ")}\``,
    `- Missing clients: \`${arrayOrEmpty(audit.missing_clients).join(", ")}\``,
    `- Audit artifact: \`${audit.path}\``,
    "",
    "## Candidate Datacore Workflow Probe",
    "",
  ];
  if (events.length) {
    for (const event of events) {
      const item = jsonObjectOrEmpty(event);
      lines.push(`- \`${item.type}\` event id \`${item.event_id}\` at \`${item.timestamp}\``);
    }
  } else {
    lines.push("- No Datacore probe event IDs were supplied to this capture.");
  }
  lines.push(
    "",
    "## Old Live / Rollback Standby State",
    "",
    `- Old live path: \`${old.path}\``,
    `- Exists: \`${old.exists}\``,
    `- Git head: \`${old.head_short}\``,
    `- Dirty: \`${old.dirty}\``,
    `- Status hash: \`${old.status_hash}\``,
    "",
    "The old live surface is not modified by this observation helper. A",
    "stable status hash across captures is evidence that the fallback repo",
    "was not changed by the observation run.",
    "",
    "## Next Step",
    "",
    "Continue observing real front-door use. When the window is complete,",
    "rerun this helper and compare the old-live status hash plus candidate",
    "Runtime evidence before moving to `DCP-READY1-3` and `DCP-READY1-4`.",
    "",
  );
  return lines.join("\n");
}
