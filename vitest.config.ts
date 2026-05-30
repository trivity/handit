import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/tests/**/*.test.ts", "apps/**/tests/**/*.test.ts"],
    environment: "node",
    hookTimeout: 30000,
    testTimeout: 30000,
  },
});
