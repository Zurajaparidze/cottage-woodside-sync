// Route handlers use the `@/lib/prisma` singleton, which reads DATABASE_URL at
// construction. For integration runs, point it at the throwaway test database so
// route tests and helper writes share one connection target.
if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

// The test suite must never call the real Anthropic API, even when a developer
// has ANTHROPIC_API_KEY set in their local `.env`. Setting it empty here (before
// env.ts / dotenv load) makes `getAnthropic()` return null, so the AI Daily Brief
// takes its deterministic path. Tests that exercise AI behaviour inject a mock
// client via `generateDailyBrief({ anthropic })`.
process.env.ANTHROPIC_API_KEY = "";
