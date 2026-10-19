# `src/adapters/shared/`

Cross-adapter helpers (pool wrappers, retry policy, shared SQL utilities) live
here only when at least two adapters need them. Postgres event-row fields,
timestamp conversion, and database error message formatting are shared by the
search and storage adapters. The
"two-or-more-callers" rule in `docs/architecture/DIRECTORY.md` governs
admission to this folder.
