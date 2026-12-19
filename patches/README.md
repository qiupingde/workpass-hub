# SQLite schema introspection patch

`drizzle-kit@0.31.10.patch` fixes SQLite introspection and push defects in the CLI and both API builds:

- The CHECK constraint map was shared between tables, so unrelated tables appeared to contain every CHECK in the database. A second unchanged `db:push` then rebuilt tables and failed on duplicate index creation.
- A non-greedy regular expression truncated CHECK expressions at the first closing parenthesis. The patch reads balanced parentheses while preserving quoted SQL.

- Rebuilding a table already recreated its indexes, but the push planner then repeated those index statements. The patch skips only the redundant `create_index` steps for rebuilt tables.

- The push planner treated `DEFAULT 0` as an absent default and unnecessarily deleted existing rows when adding a non-null column. It now checks for an absent/null default rather than its truthiness.

- Table rebuilds attempted to SELECT newly added columns from the old table. They now copy each new column’s SQL default (or NULL), preserving existing rows.

The patch does not remove, loosen, or bypass business constraints. It is applied by pnpm through `pnpm.patchedDependencies`; keep the patch file and lockfile together. When upgrading drizzle-kit, verify the upstream fix and run `pnpm exec tsx --test tests/hr-db-push.test.ts` before removing this patch.

The regression tests use temporary databases only. They verify unchanged repeated pushes, intact stored records and schema versions, nested/quoted CHECK enforcement, adding a nullable column, and a genuine CHECK-triggered table rebuild without losing existing data or duplicating indexes. Production schema changes still use reviewed migration files.
