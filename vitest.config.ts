import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.{mjs,ts}"],
    exclude: ["node_modules/**", "test/contract/**", "e2e/**"],
    // Each file in its own process, as node --test ran them: files set ORBIT_*
    // and DATA_DIR before importing Orbit, which reads them once.
    pool: "forks",
    // Many tests start an Orbit, MCP or CLI child.
    testTimeout: 60_000,
    hookTimeout: 60_000
  }
});
