# `tests/integration/`

Integration tests that exercise multiple modules without a full HTTP/MCP boundary (e.g., `MemoryService` plus contract-backed storage/search adapters wired through the adapter layer). Slice 1-7 coverage lives in `tests/e2e/` and `tests/invariants/`; this layer is reserved for tests that genuinely sit between unit and e2e.
