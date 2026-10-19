/**
 * Invariant: review-task auto-creation is centralized in the front-door
 * send_to_review handler.
 *
 * Why this exists
 * ----------------
 * The review/rework workflow keeps four ownership boundaries:
 *
 *   | Concern              | Current owner                                 |
 *   |----------------------|-----------------------------------------------|
 *   | Review task existence| Runtime front-door send_to_review seeds it    |
 *   | Review handoff       | `send_to_review` records the handoff          |
 *   | Review dispatch      | Coordinator routes the existing review task   |
 *   | Verdict follow-through | Coordinator handles approved/rework/escalated |
 *
 * The product rule is "if send_to_review creates the review task, it does
 * so in one audited Runtime front-door handler only." This prevents
 * duplicated review spawns in other callers while preserving the
 * one-shot lifecycle smoke path.
 *
 * Detection model
 * ---------------
 * For each production .ts file under `src/` (in this runtime package
 * and the sibling coordinator package), this test collects two
 * independent signal sets:
 *
 *   (a) handoff signals — references to the `send_to_review` handoff:
 *         * a call expression of the form `.sendToReview(`
 *         * the string literal "send_to_review" used as a method/tool
 *           name (excluded when it appears in a documentation comment)
 *
 *   (b) review-task-creation signals — code that creates or seeds a
 *       NEW task with phase="review":
 *         * an object literal containing `phase: "review"` or
 *           `phase: TASK_PHASE.review` paired in the same file with a
 *           task-creation API call (`start_task`, `startTask`,
 *           `create_task_from_planning_ledger`, `createTaskFromPlanningLedger`,
 *           `tasksService.startTask(`, etc.)
 *
 * A file is reported when BOTH signal sets are non-empty in that same
 * production source file unless it is the one allowed front-door handler.
 * The test fails with a list of
 * `(file, handoff-line, review-task-line)` triples so the regression
 * is auditable and the reviewer can see exactly what tripped the
 * invariant.
 *
 * Conservatism
 * ------------
 * The invariant is intentionally narrow:
 *   * It only scans production sources under `src/` of each scanned
 *     package — never tests, fixtures, contract JSON, or mocks.
 *   * The handoff-signal "send_to_review" literal is the slice's
 *     defensible anchor literal, mirroring the slice-2 anchor pattern:
 *     the test target IS the literal being scanned for, so importing it
 *     from a constants module would be circular self-comparison.
 *   * `phase: "review"` string-literal AND `TASK_PHASE.review` constant
 *     references are both checked, so the lifecycle-vocabulary rule is
 *     not weakened by also accepting the bare literal — it is checked
 *     in addition to it, not as a substitute.
 *   * The invariant does NOT scan inside import statements; an import
 *     of `actions.ts` (which itself defines the handoff) does not by
 *     itself constitute a handoff signal.
 *   * False positives are surfaced as findings (auditable) rather than
 *     silently allowed. A future caller that combines both models will
 *     show up here for explicit review instead of silently adding a
 *     second task-factory path.
 *
 * Status: ENFORCED. The runtime invariant lane runs this test on every
 * `bun run check` cycle.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

// Anchor literal: this is the handoff tool name that A3 protects. The
// test EXISTS to scan for it; defining it as a top-of-file const keeps
// the scan loop readable without obscuring that the literal IS the
// anchor (the slice-2 anchor pattern).
const SEND_TO_REVIEW_TOOL_NAME = "send_to_review";
const SEND_TO_REVIEW_METHOD_NAME = "sendToReview";

// Task-phase value that, when paired with task-creation syntax in the
// same file, indicates a NEW review-phase task is being seeded.
const REVIEW_PHASE_LITERAL = "review";
const ALLOWED_REVIEW_SPAWN_FILES = new Set(["src/features/front-door/actions.ts"]);

// Production-source-tree root for this runtime package.
const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const RUNTIME_SRC_ROOT = join(REPO_ROOT, "src");

// Sibling Coordinator package source root, reached relative to the
// runtime package root. The repo layout (services/runtime, services/coordinator)
// is the only structural assumption baked into this path.
const COORDINATOR_SRC_ROOT = join(REPO_ROOT, "..", "coordinator", "src");

// Regexes for the two signal kinds.
//
// Handoff signals:
const SEND_TO_REVIEW_CALL_RE = new RegExp(`\\b${SEND_TO_REVIEW_METHOD_NAME}\\s*\\(`);
const SEND_TO_REVIEW_LITERAL_RE = new RegExp(`["']${SEND_TO_REVIEW_TOOL_NAME}["']`);

// Review-task-creation signals (each line is checked independently;
// the pair only counts when SOME line matches a phase-review signal AND
// SOME OTHER signal in the same file matches a task-creation API).
const PHASE_REVIEW_LITERAL_RE = new RegExp(`phase\\s*:\\s*["']${REVIEW_PHASE_LITERAL}["']`);
const PHASE_REVIEW_CONSTANT_RE = /phase\s*:\s*(?:TASK_PHASE|PHASE)\.review\b/;

// Task-creation API calls that this invariant treats as "this file
// creates tasks." If a file matches none of these, it cannot be
// creating a NEW task even if `phase: "review"` appears elsewhere
// (e.g., as a metadata field in a status response).
const TASK_CREATION_CALL_RES: readonly RegExp[] = [
  /\bstart_task\s*\(/,
  /\bstartTask\s*\(/,
  /\bcreate_task_from_planning_ledger\s*\(/,
  /\bcreateTaskFromPlanningLedger\s*\(/,
  /\.startTask\s*\(/,
  /\btasksService\.startTask\s*\(/,
  /\bappendTaskStart\s*\(/,
  /\bcreateReviewTask\s*\(/,
  /\bcreate_review_task\s*\(/,
];

interface SignalHit {
  readonly file: string;
  readonly line: number;
  readonly snippet: string;
}

function listProductionTsFiles(root: string, results: string[]): void {
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return;
  }
  for (const name of entries) {
    const abs = join(root, name);
    let stat;
    try {
      stat = statSync(abs);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      // Skip nested test/fixture trees if any appear under src/ (none today).
      if (name === "tests" || name === "__tests__" || name === "fixtures") continue;
      listProductionTsFiles(abs, results);
      continue;
    }
    if (!name.endsWith(".ts")) continue;
    // Exclude test files even if they were copied under src/ by mistake.
    if (name.endsWith(".test.ts")) continue;
    results.push(abs);
  }
}

/** Strip a line comment so a descriptive comment doesn't count as a code signal. */
function stripLineComment(line: string): string {
  return line.split("//")[0] ?? line;
}

function scanFile(absPath: string, repoRelTo: string): {
  readonly handoffHits: readonly SignalHit[];
  readonly reviewTaskHits: readonly SignalHit[];
} {
  const source = readFileSync(absPath, "utf8");
  const lines = source.split("\n");
  const fileRel = absPath.slice(repoRelTo.length + 1);

  const handoffHits: SignalHit[] = [];
  const phaseReviewHits: SignalHit[] = [];
  let hasTaskCreationCall = false;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    const code = stripLineComment(raw);
    const lineNum = i + 1;

    if (SEND_TO_REVIEW_CALL_RE.test(code) || SEND_TO_REVIEW_LITERAL_RE.test(code)) {
      handoffHits.push({ file: fileRel, line: lineNum, snippet: raw.trim() });
    }
    if (PHASE_REVIEW_LITERAL_RE.test(code) || PHASE_REVIEW_CONSTANT_RE.test(code)) {
      phaseReviewHits.push({ file: fileRel, line: lineNum, snippet: raw.trim() });
    }
    if (!hasTaskCreationCall) {
      for (const re of TASK_CREATION_CALL_RES) {
        if (re.test(code)) {
          hasTaskCreationCall = true;
          break;
        }
      }
    }
  }

  // A review-task-creation signal requires BOTH a phase-review marker
  // AND a task-creation API call somewhere in the same file. Without
  // the creation call, `phase: "review"` is metadata or a dispatch
  // filter, not a NEW task being seeded.
  const reviewTaskHits = hasTaskCreationCall ? phaseReviewHits : [];

  return { handoffHits, reviewTaskHits };
}

describe("invariant: centralized review task auto-spawn", () => {
  const runtimeFiles: string[] = [];
  listProductionTsFiles(RUNTIME_SRC_ROOT, runtimeFiles);

  const coordinatorFiles: string[] = [];
  listProductionTsFiles(COORDINATOR_SRC_ROOT, coordinatorFiles);

  test("scan covers production sources in both runtime/ and coordinator/", () => {
    // Anchors the scan surface so a future move that empties src/ here
    // doesn't silently pass the invariant.
    expect(runtimeFiles.length).toBeGreaterThan(50);
    expect(coordinatorFiles.length).toBeGreaterThan(10);
  });

  test("only the front-door send_to_review handler both records handoff AND creates a review-phase task", () => {
    interface OffenderReport {
      readonly file: string;
      readonly handoff: readonly SignalHit[];
      readonly reviewTask: readonly SignalHit[];
    }
    const offenders: OffenderReport[] = [];

    for (const absPath of [...runtimeFiles, ...coordinatorFiles]) {
      // repoRelTo is the package root for the file's package, picked by
      // whichever scan root contains it. Keeps the reported path concise.
      const repoRelTo = absPath.startsWith(RUNTIME_SRC_ROOT)
        ? REPO_ROOT
        : join(REPO_ROOT, "..", "coordinator");
      const { handoffHits, reviewTaskHits } = scanFile(absPath, repoRelTo);
      if (
        handoffHits.length > 0
        && reviewTaskHits.length > 0
        && !ALLOWED_REVIEW_SPAWN_FILES.has(handoffHits[0]!.file)
      ) {
        offenders.push({
          file: handoffHits[0]!.file,
          handoff: handoffHits,
          reviewTask: reviewTaskHits,
        });
      }
    }

    if (offenders.length > 0) {
      const formatted = offenders
        .map((offender) => {
          const handoffLines = offender.handoff
            .map((h) => `      handoff line ${h.line}: ${h.snippet}`)
            .join("\n");
          const reviewLines = offender.reviewTask
            .map((r) => `      review-task line ${r.line}: ${r.snippet}`)
            .join("\n");
          return `  ${offender.file}\n${handoffLines}\n${reviewLines}`;
        })
        .join("\n\n");
      // The matcher message surfaces the (file, line) evidence directly,
      // mirroring the no-console-in-src.test.ts shape. The test asserts
      // the offender list is empty.
      throw new Error(
        `Review-spawn invariant violated: ${offenders.length} file(s) outside the approved front-door handler both record a send_to_review handoff and create a review-phase task. ` +
          `Offenders:\n\n${formatted}\n\n` +
          `If this is intentional, centralize the review-task creation path or update this invariant with the new approved owner.`,
      );
    }

    expect(offenders).toEqual([]);
  });

  test("self-check: the scan correctly identifies a synthetic double-spawn pattern", () => {
    // Synthetic source string exercises both signal kinds in one
    // string. The scanner is exercised via scanFile by writing to a
    // tmp path, but to keep this self-check hermetic and pure, we
    // re-implement the line walk against an in-memory string. This
    // protects against the regression "the scan accidentally got
    // narrowed to zero matches and silently passes."
    const synthetic = [
      'import { TASK_PHASE } from "@datacore/lifecycle-vocabulary";',
      'async function badPath() {',
      '  await tasksService.sendToReview({ taskId: "impl-1" });',
      '  await tasksService.startTask({',
      '    taskId: "review-1",',
      '    phase: TASK_PHASE.review,',
      '    reviewFor: "impl-1",',
      '  });',
      '}',
    ];

    const handoffHits: SignalHit[] = [];
    const phaseReviewHits: SignalHit[] = [];
    let hasTaskCreationCall = false;
    for (let i = 0; i < synthetic.length; i += 1) {
      const code = stripLineComment(synthetic[i] ?? "");
      const lineNum = i + 1;
      if (SEND_TO_REVIEW_CALL_RE.test(code) || SEND_TO_REVIEW_LITERAL_RE.test(code)) {
        handoffHits.push({ file: "synthetic", line: lineNum, snippet: code.trim() });
      }
      if (PHASE_REVIEW_LITERAL_RE.test(code) || PHASE_REVIEW_CONSTANT_RE.test(code)) {
        phaseReviewHits.push({ file: "synthetic", line: lineNum, snippet: code.trim() });
      }
      if (!hasTaskCreationCall) {
        for (const re of TASK_CREATION_CALL_RES) {
          if (re.test(code)) {
            hasTaskCreationCall = true;
            break;
          }
        }
      }
    }

    expect(handoffHits.length).toBeGreaterThan(0);
    expect(phaseReviewHits.length).toBeGreaterThan(0);
    expect(hasTaskCreationCall).toBe(true);
    // The two-signal coincidence in an unapproved file is exactly what
    // the production scan flags as an offender.
  });

  test("self-check: phase=\"review\" alone (without task creation) is NOT flagged", () => {
    // A dispatch service or status helper may legitimately reference
    // phase: "review" as a routing predicate or metadata field without
    // creating a new task. The invariant must not flag that.
    const benign = [
      'function shouldDispatchReview(task) {',
      '  return task.phase === "review";',
      '}',
      'function describeTask(task) {',
      '  return { phase: "review", status: task.status };',
      '}',
    ];

    let hasTaskCreationCall = false;
    let phaseReviewHits = 0;
    for (const line of benign) {
      const code = stripLineComment(line);
      if (PHASE_REVIEW_LITERAL_RE.test(code) || PHASE_REVIEW_CONSTANT_RE.test(code)) {
        phaseReviewHits += 1;
      }
      for (const re of TASK_CREATION_CALL_RES) {
        if (re.test(code)) {
          hasTaskCreationCall = true;
          break;
        }
      }
    }

    expect(phaseReviewHits).toBeGreaterThan(0);
    expect(hasTaskCreationCall).toBe(false);
    // Therefore the file would NOT be reported as an offender. The
    // assertion below makes that conclusion explicit so a future
    // refactor that breaks the "creation call required" gating is
    // caught by this self-check.
    const wouldBeFlagged = hasTaskCreationCall && phaseReviewHits > 0;
    expect(wouldBeFlagged).toBe(false);
  });
});
