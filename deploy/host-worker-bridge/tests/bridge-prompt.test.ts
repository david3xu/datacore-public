import { afterEach, describe, expect, test } from "bun:test";
import {
  buildPrompt,
  roleBoundaryForWorker,
} from "../src/dispatch/prompt-context";
import { resolveWorkerIdentity } from "../src/workers/cli-resolver";
import { buildDispatchCommand } from "../src/workers/launch";
import { createBridgeTestFixtures } from "./bridge-test-fixtures";

const bridgeFixtures = createBridgeTestFixtures();
afterEach(bridgeFixtures.cleanup);
const { makeConfig, makeTempDir, withTempEnv, writeExecutable } = bridgeFixtures;

describe("bridge prompt and model-family behavior", () => {
  test("codex prompt includes session capture step", () => {
    const prompt = buildPrompt(
      "DCP-AI13-test",
      "Project-A",
      "codex-worker@gpt-6-luna",
      "Do the work",
      "implementation",
    );

    expect(prompt).toContain("CODEX_THREAD_ID");
    expect(prompt).toContain('tool: "codex"');
    expect(prompt).toContain("PROJECT: Project-A");
    expect(prompt).toContain("ASSIGNED_TO: codex-worker@gpt-6-luna");
    expect(prompt).toContain("TASK_TYPE: implementation");
    expect(prompt).toContain("ROLE_BOUNDARY:");
    expect(prompt).toContain("You are an implementation/rework worker.");
    expect(prompt).toContain("Do not self-approve final review");
    expect(prompt).toContain("perform the work inside your role boundary");
  });

  test("complex (default) prompt does not include the routine-tier escalation fragment", () => {
    // Conservative default behaviour: prompts for complex dispatches
    // (or dispatches that didn't specify task_complexity at all)
    // must not contain the escalation block. Backwards-compatible
    // with all existing dispatch flows.
    const promptDefault = buildPrompt(
      "DCP-test-default",
      "Project-A",
      "codex-worker@gpt-6-luna",
      "Do the work",
      "implementation",
    );
    expect(promptDefault).not.toContain("TIER: routine");
    expect(promptDefault).not.toContain("escalation_requested");

    const promptComplex = buildPrompt(
      "DCP-test-complex",
      "Project-A",
      "codex-worker@gpt-6-luna",
      "Do the work",
      "implementation",
      undefined,
      undefined,
      "complex",
    );
    expect(promptComplex).not.toContain("TIER: routine");
    expect(promptComplex).not.toContain("escalation_requested");
  });

  test("routine prompt includes the escalation vocabulary fragment", () => {
    // When the dispatch was tiered down to a cheaper model, the
    // worker prompt MUST explain how to signal "I need a more
    // capable model" so the operator can spot blocked-with-
    // escalation in the event log and re-dispatch. Sub-phase 3
    // will wire the Coordinator to act on this signal
    // automatically; today the vocabulary is the contract.
    const prompt = buildPrompt(
      "DCP-test-routine",
      "Project-A",
      "codex-worker@gpt-6.1-sol",
      "Do routine maintenance",
      "implementation",
      undefined,
      undefined,
      "routine",
    );
    // The fragment is present
    expect(prompt).toContain("TIER: routine");
    // The exact escalation signal is named
    expect(prompt).toContain('status: "blocked"');
    expect(prompt).toContain("escalation_requested: true");
    expect(prompt).toContain('original_complexity: "routine"');
    expect(prompt).toContain("escalation_reason");
    // The constraint is explicit: capability ceiling, not other reasons
    expect(prompt).toContain("capability ceiling");
    // The rest of the prompt (existing structure) is intact
    expect(prompt).toContain("PROJECT: Project-A");
    expect(prompt).toContain("ASSIGNED_TO: codex-worker@gpt-6.1-sol");
    expect(prompt).toContain("warm_start for DCP-test-routine");
  });

  test("non-codex prompt omits session capture step", () => {
    const prompt = buildPrompt(
      "DCP-test",
      "Project-A",
      "claude-review@opus",
      "Do the work",
      "task",
    );

    expect(prompt).not.toContain("CODEX_THREAD_ID");
    expect(prompt).toContain("ASSIGNED_TO: claude-review@opus");
    expect(prompt).toContain("You are a review worker.");
    expect(prompt).toContain("Do not silently patch implementation");
  });

  test("surfaces TASK_BRIEF_EVENT_ID when Coordinator resolved one (ADR 0022 Phase B)", () => {
    const briefEventId = "019f1111-0000-7000-8000-000000000020";
    const prompt = buildPrompt(
      "DCP-AI13-test",
      "Project-A",
      "codex-worker@gpt-6-luna",
      "Do the work",
      "implementation",
      undefined,
      briefEventId,
    );

    expect(prompt).toContain(`TASK_BRIEF_EVENT_ID: ${briefEventId}`);
    // The new line sits between TASK_TYPE and SUMMARY so workers can
    // pick it up without rescanning the whole prompt.
    const taskTypeIndex = prompt.indexOf("TASK_TYPE:");
    const briefIndex = prompt.indexOf("TASK_BRIEF_EVENT_ID:");
    const summaryIndex = prompt.indexOf("SUMMARY:");
    expect(taskTypeIndex).toBeGreaterThan(-1);
    expect(briefIndex).toBeGreaterThan(taskTypeIndex);
    expect(summaryIndex).toBeGreaterThan(briefIndex);
  });

  test("omits TASK_BRIEF_EVENT_ID line when no brief_event_id was forwarded", () => {
    const prompt = buildPrompt(
      "DCP-AI13-test",
      "Project-A",
      "codex-worker@gpt-6-luna",
      "Do the work",
      "implementation",
    );

    // No brief means no prompt line; this protects against accidentally
    // emitting an empty "TASK_BRIEF_EVENT_ID: " header that workers
    // would parse as an empty value.
    expect(prompt).not.toContain("TASK_BRIEF_EVENT_ID");
  });

  test("accepts the synthetic 'no-events' brief_event_id sentinel verbatim", () => {
    // TaskBriefService.pickBriefEventId emits this sentinel when a task
    // has no stored events; the bridge must treat it like any other
    // non-empty string and surface it unchanged so audit can trace it
    // back to the Runtime-side defensive path.
    const sentinel = "synthetic:no-events:DCP-AI13-test";
    const prompt = buildPrompt(
      "DCP-AI13-test",
      "Project-A",
      "codex-worker@gpt-6-luna",
      "Do the work",
      "implementation",
      undefined,
      sentinel,
    );

    expect(prompt).toContain(`TASK_BRIEF_EVENT_ID: ${sentinel}`);
  });

  test("buildDispatchCommand threads payload.task_brief_event_id into the worker prompt", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");
    const briefEventId = "019f1111-0000-7000-8000-000000000021";

    withTempEnv({ DATACORE_CODEX_BIN: codexBin }, () => {
      const [command] = buildDispatchCommand(
        {
          agent_id: "codex-worker@gpt-6-luna",
          project: "datacore-platform",
          summary: "Smoke test",
          task_brief_event_id: briefEventId,
          task_id: "datacore-platform-task-brief-thread-001",
          task_type: "implementation",
        },
        makeConfig(),
      );

      // The prompt is the last argument of the codex command; assert
      // the brief id reached it end-to-end (payload → buildPrompt →
      // command array).
      const prompt = command[command.length - 1] as string;
      expect(prompt).toContain(`TASK_BRIEF_EVENT_ID: ${briefEventId}`);
    });
  });

  test("buildDispatchCommand threads payload.attempt into a PREVIOUS_ATTEMPT block", () => {
    // The unit tests cover readPriorAttemptState and buildPrompt separately.
    // This asserts the wiring at the dispatch site: without it the hint exists
    // but never reaches a worker, which is the only place it matters.
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");
    const workspace = makeTempDir();

    withTempEnv({ DATACORE_CODEX_BIN: codexBin }, () => {
      const payload = {
        agent_id: "codex-worker@gpt-6-luna",
        attempt: 2,
        project: "datacore-platform",
        summary: "Rebuild it",
        task_id: "retry-threading-001",
        task_type: "implementation",
        workspace,
      };
      const [retry] = buildDispatchCommand(payload, makeConfig());
      const retryPrompt = retry[retry.length - 1] as string;
      expect(retryPrompt).toContain("PREVIOUS_ATTEMPT");
      expect(retryPrompt).toContain("attempt 2");
      expect(retryPrompt).toContain(workspace);

      // First attempt must be untouched -- this is the common path.
      const [first] = buildDispatchCommand(
        { ...payload, attempt: 1 },
        makeConfig(),
      );
      expect(first[first.length - 1] as string).not.toContain("PREVIOUS_ATTEMPT");
    });
  });

  test("role boundaries are explicit by worker family", () => {
    expect(roleBoundaryForWorker("codex-worker@gpt-6-luna")).toContain("implementation/rework worker");
    expect(roleBoundaryForWorker("agy@gemini-3.8-flash-high")).toContain("implementation/rework worker");
    expect(roleBoundaryForWorker("claude-review@opus")).toContain("review worker");
    expect(roleBoundaryForWorker("agy-review@claude-opus-4-6-thinking")).toContain("review worker");
    expect(roleBoundaryForWorker("claude-review@opus")).toContain("not workflow coordinators");
    expect(roleBoundaryForWorker("claude-code-lifecycle-operator-local-20260514")).toContain("lifecycle recovery operator");
    expect(roleBoundaryForWorker("claude-code-lifecycle-operator-local-20260514")).toContain("Do not re-mark");
    expect(roleBoundaryForWorker("custom-worker")).toContain("dispatched worker");
  });

  test("resolves catalog families to their official CLI", () => {
    expect(resolveWorkerIdentity("codex-worker@gpt-6-luna")).toEqual({
      family: "codex-worker",
      modelAlias: "gpt-6-luna",
      tool: "codex",
    });
    expect(resolveWorkerIdentity("agy@gemini-3.8-flash-high")).toEqual({
      family: "agy",
      modelAlias: "gemini-3.8-flash-high",
      tool: "agy",
    });
    expect(resolveWorkerIdentity("agy-review@claude-opus-4-6-thinking")).toEqual({
      family: "agy-review",
      modelAlias: "claude-opus-4-6-thinking",
      tool: "agy",
    });
    expect(() => resolveWorkerIdentity("codex")).toThrow("missing '@'");
  });
});
