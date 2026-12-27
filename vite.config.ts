import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: mode === "development",
    target: "es2022",
  },
  worker: { format: "es" },
}));
