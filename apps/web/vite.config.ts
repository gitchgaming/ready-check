import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The pages, built into dist/public, which the server serves (src/start.ts).
export default defineConfig({
  root: "client",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "../dist/public",
    emptyOutDir: true,
    // Everything as files: the Content Security Policy allows no inline script or style.
    assetsInlineLimit: 0,
  },
});
