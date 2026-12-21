import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": process.env.FARAVAR_API ?? "http://127.0.0.1:8000" } },
  build: { chunkSizeWarningLimit: 900 },
  test: { include: ["src/**/*.test.ts"] },
});
