import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: "web",
  plugins: [react()],
  build: { outDir: "../dist/web", emptyOutDir: true },
  server: {
    proxy: {
      "/api": "http://localhost:3000",
      "/ws": { target: "ws://localhost:3000", ws: true },
    },
  },
  test: {
    root: ".",
    include: ["tests/**/*.test.ts"],
    // Each file starts its own database, which is slow on a busy computer.
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});
