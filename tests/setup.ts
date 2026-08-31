// Route handlers use the `@/lib/prisma` singleton, which reads DATABASE_URL at
// construction. For integration runs, point it at the throwaway test database so
// route tests and helper writes share one connection target.
if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
