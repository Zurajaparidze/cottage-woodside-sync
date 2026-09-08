import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    passWithNoTests: true,
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    // Integration tests share one Postgres database; run test files serially so
    // their TRUNCATE + seed in beforeEach don't race across workers. The unit
    // suite is small enough that this costs nothing.
    fileParallelism: false,
    coverage: {
      provider: "v8",
      include: ["src/domain/**/*.ts"],
      // test files, and declaration-only / barrel modules (no executable code)
      exclude: [
        "src/domain/**/*.test.ts",
        "src/domain/**/types.ts",
        "src/domain/analytics/index.ts",
        "src/domain/market/index.ts",
        "src/domain/market/provider.ts",
      ],
      reporter: ["text", "html"],
      thresholds: {
        statements: 92,
        branches: 75,
        functions: 95,
        lines: 92,
      },
    },
  },
});
