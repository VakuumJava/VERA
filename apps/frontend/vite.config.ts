import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Warm both lazy editor entry points before the first request. Re-optimizing
  // editor contributions mid-session would invalidate the shared worker URLs.
  optimizeDeps: {
    entries: [
      "index.html",
      "src/solver/Solver.tsx",
      "src/solver/CodeEditor.tsx",
      "src/code/RawEditor.tsx",
    ],
    include: ["@tauri-apps/api/window"],
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8765",
        ws: true,
        configure(proxy) {
          proxy.on("proxyReq", (request, incoming) => {
            const origin = incoming.headers.origin;
            if (
              origin &&
              !["http://localhost:5173", "http://127.0.0.1:5173"].includes(
                origin,
              )
            )
              return;
            if (incoming.headers["x-vera-client"] === "workbench")
              request.setHeader(
                "Authorization",
                `Bearer ${process.env.VERA_TOKEN || ""}`,
              );
          });
          proxy.on("proxyReqWs", (request, incoming) => {
            if (
              ["http://localhost:5173", "http://127.0.0.1:5173"].includes(
                incoming.headers.origin || "",
              )
            )
              request.setHeader(
                "Authorization",
                `Bearer ${process.env.VERA_TOKEN || ""}`,
              );
          });
        },
      },
    },
  },
  build: { target: "es2022" },
});
