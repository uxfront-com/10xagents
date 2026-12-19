import { defineConfig } from "vitest/config";

// Tests import `10xagents` from its source, so they run without a build. The setup file points the
// home folder at an empty one, so no test reaches a real Orca's bots.
export default defineConfig({
  resolve: { conditions: ["@10xagents/source"] },
  ssr: { resolve: { conditions: ["@10xagents/source"] } },
  test: { setupFiles: ["test/setup.ts"] },
});
