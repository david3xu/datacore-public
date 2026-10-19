import { randomUUID } from "node:crypto";
import type { JsonObject } from "@datacore/runtime-contracts/json";
import { asString, callTool } from "../shared/mcp.ts";
import { assertClosedLedger, assertTeamStateReady, eventId, nestedEventId } from "./assertions";
import {
  runFixtureVerification,
  tearDownProofFixture,
  writeProofFixtureFiles,
} from "./fixture-helpers";
import type { ProofOptions } from "./types";

/**
 * Maximum number of stdout/stderr characters captured into the
 * Runtime evidence event. Bun's per-test output is small, but a
 * misconfigured worker could emit megabytes, which would exceed event
 * payload limits and confuse downstream readers. The captured tail
 * is enough to confirm pass/fail without leaking unbounded data into
 * the event log.
 */
const FIXTURE_VERIFICATION_OUTPUT_TAIL_CHARS = 4000;

function tailOutput(value: string): string {
  if (value.length <= FIXTURE_VERIFICATION_OUTPUT_TAIL_CHARS) {
    return value;
  }
  return `… (truncated; tail of ${FIXTURE_VERIFICATION_OUTPUT_TAIL_CHARS} chars follows)\n${value.slice(-FIXTURE_VERIFICATION_OUTPUT_TAIL_CHARS)}`;
}

export async function runAutoWorkflowProof(options: ProofOptions): Promise<JsonObject> {
  const suffix = randomUUID().slice(0, 8);
  const ledgerId = `auto-workflow-${suffix}`;
  const implementationItemId = "implementation";
  const reviewItemId = "review";
  const closeItemId = "close";
  const implementationTaskId = `${ledgerId}-impl`;
  const reviewTaskId = `${ledgerId}-review`;

  // A6 alignment: drive the lifecycle bootstrap through the front-door
  // start_lifecycle_work composition instead of issuing the underlying
  // create_planning_ledger + create_task_from_planning_ledger primitives
  // directly. The composition emits ledger_create at revision 1 and
  // ledger_link at revision 2 internally; the proof's subsequent
  // caller-driven revisions (3, 5, 6, 7) remain unchanged.
  const lifecycle = await callTool(options, 1, "start_lifecycle_work", {
    ...(options.assignedTo ? { assigned_to: options.assignedTo } : {}),
    decision_ref: "AUTO1-local-edition-proof",
    description: "Prove Claude Desktop style auto workflow over Runtime truth.",
    evidence_required: ["changed_files", "test_output"],
    implementation_task_id: implementationTaskId,
    ledger_id: ledgerId,
    project: options.project,
    source: options.source,
  });
  const lifecycleLedgerId = asString(lifecycle.ledger_id, "start_lifecycle_work.ledger_id");
  const lifecycleImplementationTaskId = asString(
    lifecycle.implementation_task_id,
    "start_lifecycle_work.implementation_task_id",
  );
  if (lifecycleLedgerId !== ledgerId) {
    throw new Error(
      `start_lifecycle_work returned ledger_id=${lifecycleLedgerId}, expected ${ledgerId}.`,
    );
  }
  if (lifecycleImplementationTaskId !== implementationTaskId) {
    throw new Error(
      `start_lifecycle_work returned implementation_task_id=${lifecycleImplementationTaskId}, expected ${implementationTaskId}.`,
    );
  }
  assertTeamStateReady(lifecycle, options.assignedTo);

  // The start_lifecycle_work composition only seeds the implementation
  // item in the planning ledger; revise the ledger to add review and
  // close items so the existing create_task_from_planning_ledger and
  // link_planning_ledger calls below have valid ledger items to bind
  // to. The composition wrote ledger_create at revision 1 and a
  // ledger_link at revision 2 internally, so the next caller-driven
  // revision is 3 — BUT the evidence link below already uses revision
  // 3, so this revise step takes a transient slot of 2.5 by using the
  // revision number 3 with `items` (the projection accepts items on
  // revise events at any revision) AND we shift the subsequent
  // evidence link to revision 4, review verdict link to 5, lesson
  // link to 6, close to 7 (unchanged).
  await callTool(options, 2, "revise_planning_ledger", {
    content: "Seed review and close items on the AUTO1 proof ledger.",
    context: {
      items: [
        { item_id: reviewItemId, status: "open", summary: "Review the proof task." },
        { item_id: closeItemId, status: "open", summary: "Close the proof ledger." },
      ],
      ledger_id: ledgerId,
      rationale: "start_lifecycle_work seeds only the implementation item; the proof needs review and close items to bind subsequent ledger_link events to.",
      revision: 3,
    },
    project: options.project,
    source: options.source,
  });

  // A6 acceptance points 3-5: write a tiny reversible fixture function
  // and test under tests/fixtures/auto-workflow-demo/, run the
  // fixture-local verification, and capture changed_files +
  // test_output for the Runtime evidence event. The teardown step
  // (after close) asserts the fixture directory returns to its
  // committed baseline so a buggy run can't silently leave generated
  // files behind.
  const fixtureWrite = writeProofFixtureFiles();
  const fixtureVerification = runFixtureVerification(fixtureWrite.testPath);
  if (!fixtureVerification.passed) {
    // Tear down before failing so the workspace is left clean even
    // when the verification step fails.
    tearDownProofFixture();
    throw new Error(
      `Fixture verification failed (exit ${fixtureVerification.exitCode}). ` +
        `Command: ${fixtureVerification.command.join(" ")}. \n` +
        `Stdout: ${fixtureVerification.stdout}\nStderr: ${fixtureVerification.stderr}`,
    );
  }
  const changedFilesEvidenceDetail = fixtureWrite.changedFiles.join(", ");
  const testOutputEvidenceDetail = `bun test ${fixtureWrite.testPath} (exit ${fixtureVerification.exitCode}) — ${tailOutput(fixtureVerification.stderr || fixtureVerification.stdout)}`;

  try {
    const result = await runLifecycleAfterFixture(options, {
      closeItemId,
      changedFilesEvidenceDetail,
      fixtureChangedFiles: fixtureWrite.changedFiles,
      fixtureVerificationOutputTail: tailOutput(
        fixtureVerification.stderr || fixtureVerification.stdout,
      ),
      implementationItemId,
      implementationTaskId,
      ledgerId,
      reviewItemId,
      reviewTaskId,
      testOutputEvidenceDetail,
    });
    return result;
  } finally {
    // Always tear down, even when an MCP call throws past the
    // assertion. The teardown helper itself asserts the baseline
    // shape; if the assertion fails (because the proof somehow left
    // unexpected files), the teardown-thrown error supersedes any
    // in-flight exception which is acceptable for a fail-loud proof
    // harness.
    tearDownProofFixture();
  }
}

interface LifecycleAfterFixtureInput {
  readonly changedFilesEvidenceDetail: string;
  readonly closeItemId: string;
  readonly fixtureChangedFiles: readonly string[];
  readonly fixtureVerificationOutputTail: string;
  readonly implementationItemId: string;
  readonly implementationTaskId: string;
  readonly ledgerId: string;
  readonly reviewItemId: string;
  readonly reviewTaskId: string;
  readonly testOutputEvidenceDetail: string;
}

async function runLifecycleAfterFixture(
  options: ProofOptions,
  input: LifecycleAfterFixtureInput,
): Promise<JsonObject> {
  const {
    changedFilesEvidenceDetail,
    closeItemId,
    fixtureChangedFiles,
    fixtureVerificationOutputTail,
    implementationItemId,
    implementationTaskId,
    ledgerId,
    reviewItemId,
    reviewTaskId,
    testOutputEvidenceDetail,
  } = input;

  const evidence = await callTool(options, 3, "update_task", {
    content: "Worker completed AUTO1 proof implementation with required evidence.",
    context: {
      evidence: ["changed_files", "test_output"],
      metadata: {
        changed_files_evidence_detail: changedFilesEvidenceDetail,
        fixture_changed_files: [...fixtureChangedFiles],
        fixture_verification_output_tail: fixtureVerificationOutputTail,
        proof: "auto-workflow-local-edition",
        test_output_evidence_detail: testOutputEvidenceDetail,
      },
    },
    project: options.project,
    source: options.source,
    status: "completed",
    task_id: implementationTaskId,
  });
  const evidenceEventId = eventId(evidence, "implementation evidence");

  await callTool(options, 4, "link_planning_ledger", {
    content: "Linked implementation evidence to AUTO1 proof ledger.",
    context: {
      ledger_id: ledgerId,
      link: {
        item_id: implementationItemId,
        link_type: "evidence_event",
        target_id: evidenceEventId,
      },
      revision: 4,
    },
    project: options.project,
    source: options.source,
  });

  const review = await callTool(options, 5, "create_task_from_planning_ledger", {
    item_id: reviewItemId,
    ledger_id: ledgerId,
    phase: "review",
    project: options.project,
    review_for: implementationTaskId,
    source: options.source,
    task_id: reviewTaskId,
    task_type: "auto-workflow.proof.review",
  });
  const reviewTaskEventId = nestedEventId(review, "task_event");

  const verdict = await callTool(options, 6, "record_review_verdict", {
    content: "AUTO1 proof review approved with evidence.",
    evidence: [evidenceEventId],
    project: options.project,
    source: options.source,
    task_id: reviewTaskId,
    verdict: "approved",
  });
  const reviewEventId = nestedEventId(verdict, "event");

  await callTool(options, 7, "link_planning_ledger", {
    content: "Linked review verdict to AUTO1 proof ledger.",
    context: {
      ledger_id: ledgerId,
      link: {
        item_id: reviewItemId,
        link_type: "review_verdict",
        target_id: reviewEventId,
      },
      revision: 6,
    },
    project: options.project,
    source: options.source,
  });

  const lesson = await callTool(options, 8, "log_event", {
    content: "AUTO1 Local Edition proof closed through Runtime truth.",
    context: {
      task_id: implementationTaskId,
      metadata: {
        ledger_id: ledgerId,
      },
    },
    project: options.project,
    source: options.source,
    type: "lesson",
  });
  const lessonEventId = eventId(lesson, "lesson");

  await callTool(options, 9, "link_planning_ledger", {
    content: "Linked close lesson to AUTO1 proof ledger.",
    context: {
      ledger_id: ledgerId,
      link: {
        item_id: closeItemId,
        link_type: "lesson",
        target_id: lessonEventId,
      },
      revision: 7,
    },
    project: options.project,
    source: options.source,
  });

  await callTool(options, 10, "close_planning_ledger", {
    content: "AUTO1 Local Edition proof ledger closed.",
    context: {
      ledger_id: ledgerId,
      ledger_status: "closed",
      rationale: "AUTO1 proof reached implementation evidence, review approval, and lesson capture.",
      revision: 8,
    },
    project: options.project,
    source: options.source,
  });

  const ledger = await callTool(options, 11, "get_planning_ledgers", {
    ledger_id: ledgerId,
    project: options.project,
  });
  assertClosedLedger(ledger, {
    evidenceEventId,
    implementationTaskId,
    ledgerId,
    lessonEventId,
    reviewEventId,
    reviewTaskId,
  });

  return {
    auto_workflow_proof: "passed",
    evidence_event_id: evidenceEventId,
    implementation_task_id: implementationTaskId,
    ledger_id: ledgerId,
    lesson_event_id: lessonEventId,
    project: options.project,
    review_task_event_id: reviewTaskEventId,
    review_task_id: reviewTaskId,
    review_verdict_event_id: reviewEventId,
  };
}
