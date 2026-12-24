import { defineConfig } from "vite";
import solid from "vite-plugin-solid";

// The UI is a plain SPA. In dev it talks to a `mex serve` process on 3719
// (see `pnpm run dev`); in production the mex server serves `dist/ui` itself.
export default defineConfig({
  root: "src/ui",
  plugins: [solid()],
  build: {
    outDir: "../../dist/ui",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": { target: "http://localhost:3719", ws: true },
      // Leads to the review that is served.
      "^/$": "http://localhost:3719",
    },
  },
});
