// Saved theme and motion: a browser holding ss-ui's keys (starscape-theme,
// starscape-motion) opens in that theme and motion, right from the first
// frame, and again on the next load; a value they can't read is left alone
// and the OS decides. A choice made afterwards (the sun/moon button in the
// quick menu's title bar or in Settings > Appearance, Reduce theme motion) survives a reload;
// a ?theme preview isn't saved. Every value the keys take, with the OS in
// light and in dark, on both targets. Buttons are pressed from the keyboard
// (Playwright's WebKit stalls on clicks in the drawer).

import { activate, drawer, expect, ready, test } from "./support/fixtures.mjs";

/**
 * Every <html> data-theme / data-motion value from the first script on, and
 * what the first frame shows (a requestAnimationFrame callback runs before
 * the first paint). data-theme, data-motion and data-js are ss-ui's contract.
 */
function watchRoot() {
  if (location.pathname.startsWith("/api") || location.pathname === "/e2e-blank") return;
  const log = [];
  window.__prefs = { log, first: null };
  const snap = () => {
    const root = document.documentElement;
    return { theme: root?.getAttribute("data-theme") ?? null, motion: root?.getAttribute("data-motion") ?? null, js: Boolean(root?.hasAttribute("data-js")) };
  };
  // <html> may not exist yet when this runs, so watch the document.
  new MutationObserver(() => log.push(snap())).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-theme", "data-motion"] });
  requestAnimationFrame(() => { window.__prefs.first = snap(); });
}

/** The URLs of the target: a page on the app's origin that runs no script, the app, its Appearance settings. */
async function where({ target, launchOrbit, site }) {
  if (target === "full") {
    const orbit = await launchOrbit();
    const board = await orbit.board("Prefs check");
    return { blank: `${orbit.base}/api/health`, app: `${orbit.base}/`, appearance: orbit.boardUrl(board.slug, "/settings/appearance") };
  }
  return { blank: `${site.base}/e2e-blank`, app: site.app, appearance: `${site.app}#/b/preview/settings/appearance` };
}

async function setStorage(page, urls, items) {
  await page.goto("about:blank");
  await page.goto(urls.blank);
  await page.evaluate((entries) => {
    localStorage.clear();
    for (const [key, value] of entries) localStorage.setItem(key, value);
  }, Object.entries(items));
}

/** The icons a sun/moon button shows: "moon" (Orbit's crescent) or "sun", one per icon drawn. */
function shownIcons(button) {
  return button.evaluate((el) => [...el.querySelectorAll("svg")]
    .filter((svg) => getComputedStyle(svg).display !== "none" && svg.getBoundingClientRect().width > 0)
    .map((svg) => (svg.innerHTML.includes("M21 12.79") ? "moon" : "sun")));
}

const themeToggle = (scope) => scope.getByRole("button", { name: /^Switch to (dark|light) theme$/ });
const quickMenu = (page) => page.getByRole("dialog", { name: "Quick menu" });

/** The quick menu is open (the logo opens it from the keyboard); its title bar holds a sun/moon button. */
async function openQuickMenu(page) {
  await activate(page.getByRole("button", { name: "Quick menu", exact: true }));
  await expect(quickMenu(page)).toBeVisible();
  return themeToggle(quickMenu(page));
}

async function load(page, url) {
  await page.goto("about:blank");
  await page.goto(url);
  await ready(page);
  await page.waitForFunction(() => window.__prefs?.first);
  await page.waitForTimeout(150);
  const facts = await page.evaluate(() => {
    const root = document.documentElement;
    const keys = {};
    for (let i = 0; i < localStorage.length; i += 1) keys[localStorage.key(i)] = localStorage.getItem(localStorage.key(i));
    return { first: window.__prefs.first, log: window.__prefs.log, theme: root.getAttribute("data-theme"), motion: root.getAttribute("data-motion"), keys };
  });
  const toggle = await openQuickMenu(page);
  await expect(page.getByRole("banner").getByRole("button", { name: /^Switch to (dark|light) theme$/ }), "the top bar has no sun/moon button").toHaveCount(0);
  const seen = { label: await toggle.getAttribute("aria-label"), icons: await shownIcons(toggle) };
  await page.keyboard.press("Escape");
  await expect(quickMenu(page)).toBeHidden();
  return { ...facts, ...seen };
}

const THEMES = [["dark", "dark"], ["light", "light"], [null, "os"], ["blue", "os"]];
const MOTIONS = [["reduce", "reduce"], ["full", "full"], [null, null], ["yes", null]];

let n = 0;
for (const [storedTheme, wantTheme] of THEMES) {
  for (const [storedMotion, wantMotion] of MOTIONS) {
    const os = n % 2 ? "dark" : "light";
    n += 1;
    const expectTheme = wantTheme === "os" ? os : wantTheme;
    const name = `starscape-theme=${storedTheme ?? "(none)"} starscape-motion=${storedMotion ?? "(none)"} OS ${os}`;

    test.describe(name, () => {
      test.use({ colorScheme: os });

      test(`opens ${expectTheme}, ${wantMotion ?? "no motion choice"}, from the first frame`, { tag: "@site" }, async ({ page, context, target, launchOrbit, site, pageErrors }) => {
        await context.addInitScript(watchRoot);
        const urls = await where({ target, launchOrbit, site });
        const items = {};
        if (storedTheme !== null) items["starscape-theme"] = storedTheme;
        if (storedMotion !== null) items["starscape-motion"] = storedMotion;
        await setStorage(page, urls, items);

        for (const pass of ["first load", "next load"]) {
          const s = await load(page, urls.app);
          expect({ theme: s.theme, motion: s.motion }, `${pass}: theme and motion`).toEqual({ theme: expectTheme, motion: wantMotion });
          // With no saved theme, the first frame may leave data-theme unset and let the OS decide.
          if (wantTheme === "os") expect([null, expectTheme], `${pass}: the first frame`).toContain(s.first.theme);
          else expect(s.first.theme, `${pass}: the first frame`).toBe(expectTheme);
          expect(s.first.motion, `${pass}: the first frame's motion`).toBe(wantMotion);
          expect(s.log.filter((entry) => entry.theme && entry.theme !== expectTheme), `${pass}: never another theme`).toEqual([]);
          expect(s.icons, `${pass}: the quick menu's sun/moon button shows one icon`).toEqual([expectTheme === "dark" ? "moon" : "sun"]);
          if (pass === "first load") {
            expect(s.first.js, "data-js before first paint").toBe(true);
            expect(s.keys["starscape-theme"] ?? null, "the saved theme stays as it was").toBe(storedTheme);
            expect(s.keys["starscape-motion"] ?? null, "the saved motion stays as it was").toBe(storedMotion);
            expect(s.label, "the sun/moon button says what a press does").toBe(expectTheme === "dark" ? "Switch to light theme" : "Switch to dark theme");
          }
        }
        expect(pageErrors).toEqual([]);
      });
    });
  }
}

for (const os of ["light", "dark"]) {
  test.describe(`OS ${os}`, () => {
    test.use({ colorScheme: os });

    test("a choice made from the topbar or from Settings survives a reload; a ?theme preview isn't saved", { tag: "@site" }, async ({ page: first, context, target, launchOrbit, site }) => {
      await context.addInitScript(watchRoot);
      const errors = [];
      context.on("weberror", (error) => errors.push(String(error.error())));
      // A fresh page for each load: one WebKit page grows with each load of Orbit, and ten in a
      // row crossed the suite's memory cap (the page was OOM-killed).
      let page = first;
      const reload = async (url) => {
        const next = await context.newPage();
        await page.close();
        page = next;
        return load(page, url);
      };
      const urls = await where({ target, launchOrbit, site });
      const other = os === "dark" ? "light" : "dark";
      await setStorage(page, urls, { "starscape-theme": os, "starscape-motion": "full" });
      await reload(urls.app);

      await activate(await openQuickMenu(page));
      await expect(page.locator("html")).toHaveAttribute("data-theme", other);
      let s = await reload(urls.app);
      expect(s.theme, `the quick menu's choice (${other}) survives a reload`).toBe(other);
      expect(s.first.theme, "from the first frame").toBe(other);
      expect(s.log.every((e) => !e.theme || e.theme === other)).toBe(true);

      // Settings > Appearance has the sun/moon button too.
      await reload(urls.appearance);
      const panel = drawer(page);
      const settingsToggle = themeToggle(panel);
      await expect(settingsToggle, "Settings' sun/moon button says what a press does").toHaveAccessibleName(other === "dark" ? "Switch to light theme" : "Switch to dark theme");
      await activate(settingsToggle);
      await expect(page.locator("html")).toHaveAttribute("data-theme", os);
      const word = os === "dark" ? "Dark" : "Light";
      const icon = os === "dark" ? "moon" : "sun";
      await expect(panel.getByText(word, { exact: true }), "its word follows").toBeVisible();
      expect(await shownIcons(settingsToggle), "its icon follows").toEqual([icon]);
      await expect(page.getByText(`${word} theme enabled`), "and a toast says so").toBeVisible();
      expect(await shownIcons(await openQuickMenu(page)), "and the quick menu's").toEqual([icon]);
      s = await reload(urls.app);
      expect(s.theme, `Settings' choice (${os}) survives a reload`).toBe(os);
      expect(s.first.theme).toBe(os);
      await activate(await openQuickMenu(page));
      await expect(page.locator("html")).toHaveAttribute("data-theme", other);

      // Reduce theme motion, on and off again.
      await reload(urls.appearance);
      await activate(drawer(page).getByRole("button", { name: "Toggle reduced theme motion" }));
      await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
      s = await reload(urls.app);
      expect({ motion: s.motion, first: s.first.motion, theme: s.theme }, "Reduce theme motion survives a reload, from the first frame").toEqual({ motion: "reduce", first: "reduce", theme: other });
      await reload(urls.appearance);
      const motion = drawer(page).getByRole("button", { name: "Toggle reduced theme motion" });
      await expect(motion).toHaveAttribute("aria-pressed", "true");
      await activate(motion);
      await expect(page.locator("html")).toHaveAttribute("data-motion", "full");
      s = await reload(urls.app);
      expect({ motion: s.motion, first: s.first.motion }, "full motion survives a reload").toEqual({ motion: "full", first: "full" });

      // A ?theme preview shows from the first frame and isn't saved.
      const preview = new URL(urls.app);
      preview.searchParams.set("theme", os);
      s = await reload(preview.href);
      expect({ first: s.first.theme, theme: s.theme }, `?theme=${os} previews ${os} from the first frame`).toEqual({ first: os, theme: os });
      s = await reload(urls.app);
      expect(s.theme, "the preview isn't saved").toBe(other);
      expect(errors).toEqual([]);
    });
  });
}
