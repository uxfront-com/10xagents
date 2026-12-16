import { defineConfig } from "vitest/config";

// Tests import `10xagents` from its source, so they run without a build. The setup file points
// every place a Loop session could be at an empty folder, so no test reaches a real Loop.
export default defineConfig({
  resolve: { conditions: ["@10xagents/source"] },
  ssr: { resolve: { conditions: ["@10xagents/source"] } },
  test: { setupFiles: ["test/setup.ts"] },
});
