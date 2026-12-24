import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The pages, built into dist/public, which the server serves (src/start.ts).
export default defineConfig({
  // From this file, not the working directory, so it builds from anywhere.
  root: fileURLToPath(new URL("./client/", import.meta.url)),
  plugins: [react(), tailwindcss()],
  build: {
    outDir: fileURLToPath(new URL("./dist/public/", import.meta.url)),
    emptyOutDir: true,
    // Everything as files: the Content Security Policy allows no inline script or style.
    assetsInlineLimit: 0,
  },
});
