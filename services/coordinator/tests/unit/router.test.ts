// P1-1 (product-readiness 2026-06-10) — TaskRouter unit tests focused
// on the prefer_lean / tier dispatch hint.
//
// Acceptance from the roadmap:
//   "Task with prefer_lean: true → Coordinator dispatches to
//    lean-azure, not codex."
//
// The router is tested standalone here (no Coordinator service, no
// CLI executors, no Postgres). All we exercise is the profile-
// selection logic — given N profiles and one task, which profile
// does routeTask() return?
//
// Profile fixtures use the minimal CliExecutorProfile shape with
// realistic ids (lean@azure-gpt-5.4-mini, codex-worker@gpt-6-luna) so
// the tests look like production data.

import { describe, expect, test } from "bun:test";

import type { CliExecutorProfile, CoordinatorTask } from "../../src/executor/contract.js";
import { AmbiguousRouteError, RouteNotFoundError, TaskRouter } from "../../src/router/service.js";
import { ConfigurationError } from "@datacore/runtime-client";

function profile(overrides: Partial<CliExecutorProfile> = {}): CliExecutorProfile {
  return {
    command: ["echo", "noop"],
    envAllowlist: [],
    executorId: "exec-default",
    maxParallelism: 1,
    mcpToolBundles: ["implementation_worker"],
    mode: "cli",
    retryBudget: 3,
    sessionPolicy: "new_session",
    targetAgent: "worker-default",
    timeoutSeconds: 10,
    ...overrides,
  };
}

function leanProfile(overrides: Partial<CliExecutorProfile> = {}): CliExecutorProfile {
  return profile({
    executorId: "lean-azure-gpt-5.4-mini-implementation",
    targetAgent: "lean@azure-gpt-5.4-mini",
    tier: "lean",
    ...overrides,
  });
}

function codexProfile(overrides: Partial<CliExecutorProfile> = {}): CliExecutorProfile {
  return profile({
    executorId: "codex-gpt-5.5-implementation",
    targetAgent: "codex-worker@gpt-6-luna",
    // No tier — defaults to standard.
    ...overrides,
  });
}

describe("TaskRouter.coversPhase (front-door-owned phase skip support)", () => {
  test("reports coverage only for phases a profile declares", () => {
    const router = new TaskRouter([
      codexProfile({ phases: ["implementation", "rework"] }),
      profile({ executorId: "reviewer", phases: ["review"], targetAgent: "codex-review@x" }),
    ]);

    expect(router.coversPhase("implementation")).toBe(true);
    expect(router.coversPhase("rework")).toBe(true);
    expect(router.coversPhase("review")).toBe(true);

    // The front-door-owned phases: nothing declares them, so dispatch leaves
    // them alone instead of escalating route_not_found.
    expect(router.coversPhase("research")).toBe(false);
    expect(router.coversPhase("design")).toBe(false);
    expect(router.coversPhase("decision")).toBe(false);
    expect(router.coversPhase("close")).toBe(false);
  });

  test("an unphased profile covers every phase, so Coordinator still owns the work", () => {
    // Mirrors profileMatchesTask: a profile with no phases filter matches any
    // phase. Such a profile really can take a research task, so the skip must not
    // fire and the task must keep flowing through normal routing.
    const router = new TaskRouter([codexProfile()]);

    expect(router.coversPhase("research")).toBe(true);
    expect(router.coversPhase("close")).toBe(true);
  });

  test("an explicitly empty phases list is treated as no filter, not as zero coverage", () => {
    const router = new TaskRouter([codexProfile({ phases: [] })]);

    expect(router.coversPhase("research")).toBe(true);
  });

  test("an operator-registered research profile makes research dispatchable again", () => {
    // The skip is conditional on the routing table, not a hard rule. Registering
    // a profile that declares a front-door-owned phase opts back into dispatch.
    const router = new TaskRouter([codexProfile({ phases: ["research"] })]);

    expect(router.coversPhase("research")).toBe(true);
    expect(router.coversPhase("design")).toBe(false);
  });
});

function task(overrides: Partial<CoordinatorTask> = {}): CoordinatorTask {
  return {
    project: "proj-test",
    summary: "test task",
    taskId: "t-prefer-lean-001",
    ...overrides,
  };
}

describe("TaskRouter prefer_lean hint (P1-1 — acceptance)", () => {
  test("prefer_lean=true + lean profile available → routes to lean (not codex)", () => {
    // The roadmap's literal acceptance: prefer_lean=true diverts the
    // task from the standard tier (codex) to the lean tier.
    const router = new TaskRouter([leanProfile(), codexProfile()]);
    const t = task({ context: { prefer_lean: true } });
    const routed = router.routeTask(t);
    expect(routed.executorId).toBe("lean-azure-gpt-5.4-mini-implementation");
    expect(routed.targetAgent).toBe("lean@azure-gpt-5.4-mini");
    expect(routed.tier).toBe("lean");
  });

  test("prefer_lean absent → existing default behavior unchanged (ambiguous between lean+codex with no disambiguator)", () => {
    // The default routing path must NOT regress for any of the ~100%
    // of tasks that don't carry the hint. With BOTH lean and codex
    // profiles registered and no other constraints, routing is
    // ambiguous — same as it would have been pre-P1-1. The tier
    // filter is a no-op when prefer_lean is absent.
    const router = new TaskRouter([leanProfile(), codexProfile()]);
    const t = task(); // no context
    expect(() => router.routeTask(t)).toThrow(AmbiguousRouteError);
  });

  test("prefer_lean=false → treated as no preference (standard path)", () => {
    // Explicit prefer_lean=false should behave identically to absent —
    // the hint is opt-IN only, never opt-OUT (there's nothing to opt
    // out of in the default behavior).
    const router = new TaskRouter([leanProfile()]);
    const t = task({
      assignedTo: "lean@azure-gpt-5.4-mini",
      context: { prefer_lean: false },
    });
    const routed = router.routeTask(t);
    // With prefer_lean=false the lean tier is NOT filtered IN, but it
    // still routes to lean because that's the assigned_to agent.
    expect(routed.executorId).toBe("lean-azure-gpt-5.4-mini-implementation");
  });

  test("prefer_lean='true' (string) → strict match, NOT recognized as opt-in", () => {
    // The hint is strictly boolean. A string "true" is NOT a valid
    // opt-in — this guards against operator scripts that accidentally
    // JSON-stringify their booleans (a common footgun).
    const router = new TaskRouter([leanProfile(), codexProfile()]);
    const t = task({ context: { prefer_lean: "true" } });
    // Should NOT take the lean path; should ambiguous because both
    // profiles match the (otherwise constraint-less) task.
    expect(() => router.routeTask(t)).toThrow(AmbiguousRouteError);
  });

  test("prefer_lean=true + ZERO lean profiles in project → RouteNotFoundError", () => {
    // If the operator opts in but no lean-tier profile is registered,
    // routing must fail loudly with the existing remediation shape
    // (not silently fall through to codex — that would defeat the
    // intent of the hint).
    const router = new TaskRouter([codexProfile()]);
    const t = task({ context: { prefer_lean: true } });
    expect(() => router.routeTask(t)).toThrow(RouteNotFoundError);
  });

  test("prefer_lean=true + multiple lean profiles match → AmbiguousRouteError", () => {
    // When multiple lean profiles equally match, the existing
    // specificity-tie-break + ambiguous-error logic applies. The
    // prefer_lean filter doesn't bypass disambiguation.
    const router = new TaskRouter([
      leanProfile({ executorId: "lean-mini-a", targetAgent: "lean@azure-gpt-5.4-mini" }),
      leanProfile({ executorId: "lean-mini-b", targetAgent: "lean@azure-gpt-5.4-mini-alt" }),
    ]);
    const t = task({ context: { prefer_lean: true } });
    expect(() => router.routeTask(t)).toThrow(AmbiguousRouteError);
  });

  test("prefer_lean=true + multiple lean profiles, narrowed by phase → routes to the one matching phase", () => {
    // Specificity scoring still applies. The lean profile with a
    // matching phase wins over the lean profile without.
    const router = new TaskRouter([
      leanProfile({ executorId: "lean-impl", phases: ["implementation"] }),
      leanProfile({ executorId: "lean-review", phases: ["review"] }),
    ]);
    const t = task({
      phase: "implementation",
      context: { prefer_lean: true },
    });
    const routed = router.routeTask(t);
    expect(routed.executorId).toBe("lean-impl");
  });
});

describe("TaskRouter prefer_lean + explicit executor_profile_id interaction (P1-1)", () => {
  test("explicit executor_profile_id wins over prefer_lean (explicit non-lean still routes)", () => {
    // Both hints set: explicit ID for codex, prefer_lean=true. The
    // explicit ID is strictly more specific — caller asked for THAT
    // profile by id. The tier filter is bypassed so we route to the
    // requested profile. This avoids the "set both and get
    // RouteNotFoundError" trap.
    const router = new TaskRouter([leanProfile(), codexProfile()]);
    const t = task({
      context: {
        prefer_lean: true,
        executor_profile_id: "codex-gpt-5.5-implementation",
      },
    });
    const routed = router.routeTask(t);
    expect(routed.executorId).toBe("codex-gpt-5.5-implementation");
    expect(routed.tier).toBeUndefined(); // codex profile is not lean-tier
  });

  test("explicit executor_profile_id pointing at a lean profile → routes to that profile", () => {
    // Verifies the explicit path works for lean profiles too — not
    // just a hypothetical bypass for non-lean.
    const router = new TaskRouter([leanProfile(), codexProfile()]);
    const t = task({
      context: {
        executor_profile_id: "lean-azure-gpt-5.4-mini-implementation",
      },
    });
    const routed = router.routeTask(t);
    expect(routed.executorId).toBe("lean-azure-gpt-5.4-mini-implementation");
  });

  test("explicit executor_profile_id (no prefer_lean) routes to that profile regardless of tier", () => {
    // Baseline check: explicit-ID routing path is unchanged from
    // pre-P1-1. The tier field is a no-op when the caller pinned an
    // executor profile.
    const router = new TaskRouter([leanProfile(), codexProfile()]);
    const t = task({
      context: { executor_profile_id: "codex-gpt-5.5-implementation" },
    });
    const routed = router.routeTask(t);
    expect(routed.executorId).toBe("codex-gpt-5.5-implementation");
  });
});

describe("TaskRouter prefer_lean + assigned_to interaction (P1-1)", () => {
  test("assigned_to set + prefer_lean=true + lean profile targets that agent → routes to it", () => {
    // assigned_to constrains to a specific targetAgent. When the
    // lean profile happens to target that agent, both filters pass
    // and routing succeeds.
    const router = new TaskRouter([leanProfile(), codexProfile()]);
    const t = task({
      assignedTo: "lean@azure-gpt-5.4-mini",
      context: { prefer_lean: true },
    });
    const routed = router.routeTask(t);
    expect(routed.executorId).toBe("lean-azure-gpt-5.4-mini-implementation");
  });

  test("assigned_to=codex + prefer_lean=true → RouteNotFoundError (filters are AND-ed)", () => {
    // The operator asked for codex by agent id AND for the lean tier.
    // Those are contradictory — no profile satisfies both. Routing
    // should fail loudly, not silently pick one or the other.
    const router = new TaskRouter([leanProfile(), codexProfile()]);
    const t = task({
      assignedTo: "codex-worker@gpt-6-luna",
      context: { prefer_lean: true },
    });
    expect(() => router.routeTask(t)).toThrow(RouteNotFoundError);
  });
});

describe("TaskRouter tier field is opt-in (P1-1 — backwards-compat)", () => {
  test("profiles without tier still route as standard for tasks without prefer_lean", () => {
    // Pre-P1-1 profiles (no tier field) must continue routing
    // identically. The tier filter is gated on prefer_lean=true so
    // it's a no-op for every existing task.
    const router = new TaskRouter([codexProfile()]);
    const t = task({ assignedTo: "codex-worker@gpt-6-luna" });
    const routed = router.routeTask(t);
    expect(routed.tier).toBeUndefined();
    expect(routed.executorId).toBe("codex-gpt-5.5-implementation");
  });

  test("tier='lean' profile remains routable as standard target when prefer_lean is absent", () => {
    // A lean profile is still a valid match for tasks that don't
    // prefer lean (when constraints select it directly via
    // assigned_to or executor_profile_id). The tier doesn't EXCLUDE
    // lean profiles from non-lean routing; it just makes them
    // eligible for lean-preferring routing.
    const router = new TaskRouter([leanProfile()]);
    const t = task({ assignedTo: "lean@azure-gpt-5.4-mini" });
    const routed = router.routeTask(t);
    expect(routed.executorId).toBe("lean-azure-gpt-5.4-mini-implementation");
  });
});
describe("TaskRouter isDefault tie-break (Gap-10 — automatic default reviewer)", () => {
  // A review task auto-created by the front-door carries no assigned_to and
  // no executor_profile_id. Pre-Gap-10 that tied across every review-phase
  // profile and the Coordinator escalated (executor_profile_too_many_match).
  // The single profile marked isDefault now breaks that tie automatically,
  // while explicit selection and the fail-loud contract are preserved.
  function reviewProfile(
    executorId: string,
    targetAgent: string,
    overrides: Partial<CliExecutorProfile> = {},
  ): CliExecutorProfile {
    return profile({
      executorId,
      targetAgent,
      phases: ["review"],
      mcpToolBundles: ["review_worker"],
      ...overrides,
    });
  }

  test("unassigned task tying across review profiles routes to the single isDefault profile", () => {
    const router = new TaskRouter([
      reviewProfile("codex-gpt-5.4-review", "codex-review@gpt-6.1-sol"),
      reviewProfile("codex-gpt-5.5-review", "codex-review@gpt-6.1-sol", { isDefault: true }),
      reviewProfile("codex-gpt-5.4-mini-review", "codex-review@gpt-6.1-sol"),
    ]);
    const routed = router.routeTask(task({ phase: "review" }));
    expect(routed.executorId).toBe("codex-gpt-5.5-review");
    expect(routed.targetAgent).toBe("codex-review@gpt-6.1-sol");
  });

  test("explicit assigned_to still wins over the isDefault tie-break", () => {
    const router = new TaskRouter([
      reviewProfile("codex-gpt-5.4-review", "codex-review@gpt-6-astra"),
      reviewProfile("codex-gpt-5.5-review", "codex-review@gpt-6.1-sol", { isDefault: true }),
    ]);
    // assigned_to names the non-default agent; explicit selection narrows the
    // match set before the tie-break runs, so the default must NOT win.
    const routed = router.routeTask(task({ phase: "review", assignedTo: "codex-review@gpt-6-astra" }));
    expect(routed.executorId).toBe("codex-gpt-5.4-review");
  });

  test("a tie with no isDefault profile still fails loud (AmbiguousRouteError)", () => {
    const router = new TaskRouter([
      reviewProfile("codex-gpt-5.4-review", "codex-review@gpt-6.1-sol"),
      reviewProfile("codex-gpt-5.5-review", "codex-review@gpt-6.1-sol"),
    ]);
    expect(() => router.routeTask(task({ phase: "review" }))).toThrow(AmbiguousRouteError);
  });

  test("more than one isDefault profile sharing a scope is rejected at construction (fail loud)", () => {
    // Two defaults in the same (phase/project/task_type) scope would tie with
    // each other and defeat the tie-break — the router rejects this config at
    // construction rather than surfacing a per-task AmbiguousRouteError later.
    expect(
      () =>
        new TaskRouter([
          reviewProfile("codex-gpt-5.4-review", "codex-review@gpt-6.1-sol", { isDefault: true }),
          reviewProfile("codex-gpt-5.5-review", "codex-review@gpt-6.1-sol", { isDefault: true }),
        ]),
    ).toThrow(ConfigurationError);
  });
});
