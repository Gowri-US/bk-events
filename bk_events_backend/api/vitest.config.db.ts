import { defineConfig } from 'vitest/config';

/** Real-database tests (concurrency). Needs INTEGRATION_DATABASE_URL pointing at a migrated database. */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: { globals: true, root: './', include: ['**/*.db-spec.ts'], testTimeout: 30_000 },
});
