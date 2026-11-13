// The web app (web/): React on Vite, in two editions from one source.
//
//   full     what `orbit run` serves and npm ships: the app over HTTP;
//   preview  the browser edition (the site's /app/): Orbit's core in the
//            page, over IndexedDB.
//
// ORBIT_EDITION picks one (build.mjs sets it). The edition decides only which
// OrbitClient the app opens (web/src/clients/), so everything else is shared.
// styles.css isn't Vite's: build.mjs bundles it as before and the page links it.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const edition = process.env.ORBIT_EDITION === "preview" ? "preview" : "full";
const version = (JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string }).version;
const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: here("./web"),
  base: "./",
  publicDir: false,
  plugins: [react(), babel({ presets: [reactCompilerPreset()] })],
  define: {
    __ORBIT_EDITION__: JSON.stringify(edition),
    __ORBIT_VERSION__: JSON.stringify(version)
  },
  resolve: {
    alias: {
      "#orbit-client": here(edition === "preview" ? "./web/src/clients/browser.ts" : "./web/src/clients/http.ts")
    }
  },
  build: {
    outDir: here(`./dist/${edition}`),
    emptyOutDir: true,
    target: "es2022",
    sourcemap: true,
    assetsDir: "js",
    // The app's own chunks; the page's CSS is build.mjs's.
    cssCodeSplit: false,
    // No <link rel=modulepreload>: WebKit warns that a preloaded chunk wasn't
    // used (it was, by the entry's import). build.mjs reads the manifest to
    // know which chunks the first load takes.
    modulePreload: false,
    manifest: "manifest.json",
    // The browser edition's first chunk holds Orbit's core; build.mjs reports the sizes.
    chunkSizeWarningLimit: 1024,
    rolldownOptions: {
      // The React Compiler's Babel pass is most of the build's time, by design.
      checks: { pluginTimings: false },
      output: {
        entryFileNames: "js/app.[hash].js",
        chunkFileNames: "js/chunk.[hash].js"
      }
    }
  }
});
