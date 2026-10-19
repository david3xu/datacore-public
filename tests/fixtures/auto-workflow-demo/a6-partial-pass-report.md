# A6 Partial-Pass Report

## Result

Partial pass. The live auto-workflow baseline completed against the active
`datacore-local` Runtime, but the current proof harness does not yet satisfy
the full A6 acceptance shape because it does not populate this fixture and does
not drive the lifecycle through `start_lifecycle_work`.

## Live baseline evidence

Command:

```bash
env -i HOME="$HOME" PATH="$PATH" bun proofs/auto-workflow/proof.ts run --auto-discover --role desktop --project auto-workflow-a6-demo-20260511
```

Observed:

| Field | Value |
| --- | --- |
| Result | `auto_workflow_proof: passed` |
| Active workspace | `datacore-local` |
| Runtime container | `datacore-local-runtime-1` |
| Runtime host port | `53123` |
| MCP tools available | `28` |
| Ledger | `auto-workflow-449213d2` |
| Implementation task | `auto-workflow-449213d2-impl` |
| Evidence event | `019e1496-9f57-70c9-a6d8-88918d3f4eea` |
| Review task | `auto-workflow-449213d2-review` |
| Review verdict | `019e1496-9f63-70dc-aa02-25af80d9d874` |
| Lesson event | `019e1496-9f6b-719c-a638-7876374b5ccd` |

## What worked

1. Active-workspace auto-discovery selected the live `datacore-local` stack.
2. Role-based credentials resolved from the active workspace's generated
   `client-tokens.env`.
3. MCP surface preflight passed before lifecycle writes.
4. The existing primitive proof created a planning ledger, implementation task,
   evidence event, review task, review verdict, close lesson, and closed ledger.

## What did not meet A6

1. The proof did not write a tiny reversible function or test under
   `tests/fixtures/auto-workflow-demo/`.
2. The proof did not verify teardown back to this fixture's committed baseline.
3. The proof did not call `start_lifecycle_work`; it still calls
   `create_planning_ledger` and `create_task_from_planning_ledger` directly.
4. The proof did not observe real worker dispatch for a fixture edit; it
   simulated implementation completion through direct `update_task` evidence.

## Next concrete fix

Update `proofs/auto-workflow/run-proof.ts` so the A6 path:

1. Adds `MCP_TOOL_START_LIFECYCLE_WORK` to the required preflight tools.
2. Calls `start_lifecycle_work` to seed the implementation task.
3. Writes a tiny deterministic fixture function under
   `tests/fixtures/auto-workflow-demo/src/` and a matching test under
   `tests/fixtures/auto-workflow-demo/tests/`, then removes the generated
   source during teardown so the committed root fixture keeps only docs,
   placeholders, and specs.
4. Runs the fixture-local verification.
5. Records changed-file and test-output evidence against the Runtime task.
6. Creates or routes the review task according to the current caller-seeds-review
   model.
7. Tears down generated fixture files and asserts only README, the partial-pass
   report, `.gitkeep` placeholders, and committed specs remain.

Until that fix lands, A6 should be reported as a partial pass, not a full pass.

## Second-pass results (2026-05-11)

Claude Desktop retried the demo against the current-source Runtime after the
Claude Desktop config and bridge were verified against the active
`datacore-local` workspace. This pass moved A6 from "unknown" to
substantively partial-passed at a named boundary.

Observed Runtime chain:

| Step | Evidence |
| --- | --- |
| Decision captured | `019e150f-e3f3` |
| Lifecycle work started | `019e150f-fa41` |
| Evidence update written | `019e1511-fd4c` |
| Review transition requested | `019e1513-efc9` |
| Worker wake action requested | `019e1522-5804-73d8-84c6-523f6db61487` |

The live path confirmed `start_lifecycle_work`, `update_task`,
`send_to_review`, and the review preparation flow in chat-driven mode. It also
confirmed the decision-readiness gate, evidence schema, context schema, and A3
separation-of-duties behavior against the deployed Runtime.

The pass stopped at a real dispatch boundary, not a source/config uncertainty:
`wake_worker` recorded the action request, but dispatch preflight reported a
stale executor capability projection, and no eligible worker had live launcher
presence. Those findings are tracked separately as
`dispatch-preflight-projection-staleness-blocks-autonomy` and
`worker-launcher-presence-required-for-real-dispatch`.
