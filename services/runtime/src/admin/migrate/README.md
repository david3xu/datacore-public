# `src/admin/migrate/`

Schema migration runner. v1 applies `src/adapters/storage/postgres/schema.sql` idempotently at startup; a real migration tool lands here when v1.1+ schema changes start landing.
