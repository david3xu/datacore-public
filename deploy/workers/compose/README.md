# Compose Worker Assets

Last updated: 2026-09-25

This directory is the explicit B1 home for compose/local-edition worker
helper assets.

Current assets re-homed here:

- `complete-task.sh` — compose/local proof worker helper used by
  compose/local executor profiles; the worker agent id is injected by the
  operator boundary. For a review-phase task it records an `approved` verdict
  through `record_review_verdict` (the Runtime then completes the review in the
  same write); for any other task it marks the task completed. It used to mark
  review tasks completed directly, which the Runtime refuses, so no compose
  review could finish. Covered by
  `packages/worker-runtime/tests/compose-complete-task.test.ts`.

`complete-task.sh` now follows the same defensive Bun lookup used by the
AI-team wrappers so local proof runs still work when `HOME` is absent and
PATH is intentionally minimal.

These assets remain deploy helpers. Runtime and Coordinator ownership
boundaries do not change.
