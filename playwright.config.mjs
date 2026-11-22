// Orbit's browser suite: the web app driven as people drive it, on two targets.
//
//   full  `orbit run` serving dist/full, started per test
//         through test/support/orbit-under-test.mjs (TEST_ORBIT_CMD names the
//         bin, so the same specs judge any build of Orbit);
//   site  the site edition (dist/site): the landing at / and the browser
//         edition, on IndexedDB, at /app/. Only tests tagged @site run there.
//
// globalSetup builds dist/full, dist/preview and dist/site once
// (`node build.mjs --edition=full`, `--edition=preview`, `--edition=site`);
// E2E_BUILD=0 skips that and tests whatever is built.
//
//   npx playwright test                                   every engine and target
//   npx playwright test --project=chromium-full e2e/quick-menu.spec.mjs
//   npx playwright test --project=webkit-site --no-deps   one WebKit project alone
//   E2E_RENDERS=1 npx playwright test --project=renders   the baseline renders
//
// Run with TEST_SCRATCH set (each Orbit's scratch folder goes under it) and
// ORBIT_ACCESS_TOKEN unset. Orbits listen on ports 4350 to 4359 (ORBIT_E2E_PORTS=<from>-<to> sets another range, ORBIT_E2E_OUTPUT another output folder).

import { defineConfig } from "@playwright/test";

// Playwright's WebKit takes 1.6 to 1.8 GB for one worker on this app, so under a 2.4 GB cap a
// second WebKit (or Chromium beside it) gets OOM-killed ("Page crashed"). WebKit therefore runs
// alone, one worker, after Chromium: webkit-full after both Chromium projects, webkit-site after
// webkit-full. Run one WebKit project by itself with --no-deps.
const projects = [
  { name: "chromium-full", use: { browserName: "chromium", target: "full" }, grepInvert: /@renders/ },
  { name: "chromium-site", use: { browserName: "chromium", target: "site" }, grep: /@site/, grepInvert: /@renders/ },
  { name: "webkit-full", use: { browserName: "webkit", target: "full" }, grepInvert: /@renders/, workers: 1, dependencies: ["chromium-full", "chromium-site"] },
  { name: "webkit-site", use: { browserName: "webkit", target: "site" }, grep: /@site/, grepInvert: /@renders/, workers: 1, dependencies: ["webkit-full"] }
];
if (process.env.E2E_RENDERS === "1") {
  projects.push({ name: "renders", use: { browserName: "chromium", target: "full" }, grep: /@renders/ });
}

export default defineConfig({
  testDir: "e2e",
  testMatch: /\.spec\.mjs$/,
  globalSetup: "./e2e/support/global-setup.mjs",
  outputDir: process.env.ORBIT_E2E_OUTPUT || ".tmp/e2e-results",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 8_000 },
  reporter: [["list"]],
  use: {
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 1,
    actionTimeout: 10_000,
    trace: "retain-on-failure"
  },
  projects
});
