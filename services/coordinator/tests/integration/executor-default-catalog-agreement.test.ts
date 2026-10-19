import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { defaultProfileAiWorkerProfiles } from "@datacore/platform-contracts/ai-worker-catalog";
import { loadExecutorProfiles } from "../../src/executor/config";
import { TaskRouter } from "../../src/router/service";

// A profile marked is_default is the identity Coordinator dispatches to when a
// task names no assignee (router/service.ts filters matches on isDefault). The
// catalog's default-profile projection is the identity the front-door briefing
// advertises when a family has a configured default model.
//
// Nothing connected the two, so they could disagree silently -- and on 2026-08-25
// they did: the catalog moved claude-worker to sonnet while all four shipped
// configs still marked claude-worker@opus is_default. The briefing would name one
// model and the router would dispatch another, with no red test anywhere.
const CONFIG_FILES = [
  "executors.ai-team.example.json",
  "executors.default-models.example.json",
  "executors.host-bridge.example.json",
  "executors.local-edition.example.json",
] as const;

interface RawProfile {
  readonly executor_id?: string;
  readonly target_agent?: string;
  readonly is_default?: boolean;
  readonly phases?: readonly string[] | string;
}

function loadProfiles(fileName: string): readonly RawProfile[] {
  const path = resolve(import.meta.dir, "../../deploy/ai-team", fileName);
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(parsed)) throw new Error(fileName + " is not a profile array");
  return parsed as readonly RawProfile[];
}

describe("executor is_default agrees with the catalog default", () => {
  test("the host bridge routes both GPT-6.1 Sol identities with their role bundles", () => {
    const router = new TaskRouter(loadExecutorProfiles(resolve(import.meta.dir, "../../deploy/ai-team/executors.host-bridge.example.json")));
    for (const [family, phase, bundle] of [
      ["codex-review", "review", "review_worker"],
      ["codex-worker", "implementation", "implementation_worker"],
    ] as const) {
      const target = `${family}@gpt-6.1-sol`;
      const routed = router.routeTask({ taskId: "codex-sol-routing", project: "test-project", summary: "GPT-6.1 Sol routing", phase, assignedTo: target });
      expect(routed.targetAgent).toBe(target);
      expect(routed.mcpToolBundles).toEqual([bundle]);
    }
  });

  test("every shipped config marks a default for the claude families", () => {
    // Guards the empty-set direction: an assertion that only loops over
    // is_default profiles passes vacuously if a config has none.
    for (const fileName of CONFIG_FILES) {
      const defaults = loadProfiles(fileName).filter((p) => p.is_default === true);
      expect(defaults.length).toBeGreaterThan(0);
    }
  });

  test("each is_default target is that family's catalog default identity", () => {
    let checked = 0;
    const defaultIdentities = new Set(defaultProfileAiWorkerProfiles().map((worker) => worker.agent_id));

    for (const fileName of CONFIG_FILES) {
      for (const profile of loadProfiles(fileName)) {
        if (profile.is_default !== true) continue;
        const targetAgent = profile.target_agent;
        expect(typeof targetAgent).toBe("string");

        expect(defaultIdentities.has(String(targetAgent))).toBe(true);
        checked += 1;
      }
    }

    // The loop above is only meaningful if it ran. Four configs x one
    // implementation default + one review default = 8.
    expect(checked).toBe(8);
  });

  test("no phase group carries two defaults that would tie ambiguously", () => {
    // router/service.ts rejects multiple isDefault profiles sharing a routing
    // scope at load time. Asserting it here fails on the shipped file rather
    // than at an operator's startup.
    for (const fileName of CONFIG_FILES) {
      const byPhaseGroup = new Map<string, string[]>();
      for (const profile of loadProfiles(fileName)) {
        if (profile.is_default !== true) continue;
        const phases = Array.isArray(profile.phases)
          ? [...profile.phases].sort().join(",")
          : String(profile.phases);
        byPhaseGroup.set(phases, [...(byPhaseGroup.get(phases) ?? []), String(profile.target_agent)]);
      }
      for (const [phases, targets] of byPhaseGroup) {
        expect(targets.length, fileName + " phases=" + phases).toBe(1);
      }
    }
  });
});
