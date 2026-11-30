import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
    // `server-only` is a marker that Next resolves at build time; tests use the empty stub it ships.
    alias: { "server-only": "next/dist/compiled/server-only/empty.js" },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    globals: true,
    // The jsdom component tests take well under a second on an idle machine but came close to
    // vitest's 5 s default when other builds ran at the same time; 15 s keeps `npm run qa` steady.
    testTimeout: 15_000,
    // Agent worktrees live under .claude/worktrees and carry their own copies of the tests;
    // agents' scratch copies live in .scratch*/ (final review D, Minor 5).
    exclude: ["**/node_modules/**", "**/.next/**", ".claude/**", "e2e/**", "**/.scratch*/**", "**/.superpowers/**"],
  },
});
