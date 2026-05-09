/**
 * Vitest global setup: refuse to run backend tests against a non-test database.
 *
 * Many test files truncate `collections`, `documents`, `document_chunks`,
 * `conversations`, and `conversation_messages` in `beforeEach`. If those tests
 * point at a real DB, data is lost. This guard fails fast before any test runs.
 *
 * Rules (stricter than before — the previous version allowed any DB on port
 * 35432 and silently skipped when DATABASE_URL was unset, which meant tests
 * could fall through to hardcoded defaults that referenced the dev DB name):
 *
 *   1. DATABASE_URL MUST be set. Running `pnpm test` from a shell that hasn't
 *      explicitly targeted a test DB is rejected — `make test` sets this for
 *      you.
 *   2. The database name MUST contain "test" (case-insensitive). Port-based
 *      allow-listing is removed because the dev and test DBs often share a
 *      Postgres instance (different databases on port 54320).
 *   3. `CONTEXT_BRAIN_TEST_DB_OK=1` is the only escape hatch and should be
 *      used sparingly — it silences the guard entirely.
 */
const raw = process.env.DATABASE_URL;
const override = process.env.CONTEXT_BRAIN_TEST_DB_OK === '1';

if (!raw && !override) {
  throw new Error(
    `\n\n❌ REFUSING TO RUN BACKEND TESTS — DATABASE_URL is not set.\n` +
      `   Tests truncate core tables and must target an explicit test database.\n\n` +
      `   Options:\n` +
      `     1) Run via make: \`make test\` (sets DATABASE_URL to context_brain_test).\n` +
      `     2) Set it explicitly, e.g.\n` +
      `        DATABASE_URL=postgres://postgres:postgres@localhost:54320/context_brain_test pnpm test\n` +
      `     3) If you are ABSOLUTELY sure, set CONTEXT_BRAIN_TEST_DB_OK=1 to override.\n`,
  );
}

if (raw && !override) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`DATABASE_URL is not a valid URL: ${raw}`);
  }
  const dbName = url.pathname.replace(/^\//, '');
  if (!dbName.toLowerCase().includes('test')) {
    throw new Error(
      `\n\n❌ REFUSING TO RUN BACKEND TESTS against DATABASE_URL="${raw}".\n` +
        `   The database name "${dbName}" does not contain "test", and several\n` +
        `   test files truncate core tables in beforeEach — this would destroy real data.\n\n` +
        `   Options:\n` +
        `     1) Point at a dedicated test database (name must contain "test"), e.g.\n` +
        `        DATABASE_URL=postgres://postgres:postgres@localhost:54320/context_brain_test pnpm test\n` +
        `     2) If you are ABSOLUTELY sure, set CONTEXT_BRAIN_TEST_DB_OK=1 to override.\n`,
    );
  }
}
