import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const python = existsSync("../backend/.venv/bin/python") ? ".venv/bin/python" : "python";
// Its own ports, so a development server on 8000 and 5173 is left alone.
export default defineConfig({
  testDir: "e2e", workers: 1, timeout: 30_000,
  use: { baseURL: "http://127.0.0.1:4183", locale: "fa-IR", trace: "retain-on-failure" },
  webServer: [
    { command: `${python} -m tests.stack 8013`, cwd: "../backend", url: "http://127.0.0.1:8013/api/v1/health", timeout: 60_000, gracefulShutdown: { signal: "SIGINT", timeout: 10_000 } },
    { command: "npx vite preview --host 127.0.0.1 --port 4183 --strictPort", url: "http://127.0.0.1:4183", env: { FARAVAR_API: "http://127.0.0.1:8013" } },
  ],
});
