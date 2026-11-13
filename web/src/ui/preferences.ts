// Theme and motion: @starlove/ui's preferences (ss-ui 3.4). theme-init.js
// (index.html) applies the saved choices before first paint; this starts the
// rest once. Orbit's styles key off <html data-theme> alone (they have no
// prefers-color-scheme rules), so with nothing saved the OS's theme is
// written there, without saving it, and follows the OS.

import { THEME_KEY, initPrefs, setTheme, themeMode } from "@starlove/ui/prefs";

const DARK = "(prefers-color-scheme: dark)";

function savedTheme(): string | null {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null; // Storage is blocked: nothing is saved.
  }
}

function osDark(): MediaQueryList | null {
  try {
    return matchMedia(DARK);
  } catch {
    return null;
  }
}

/** Starts the preferences (before anything reads the theme); returns the undo. */
export function startPreferences(): () => void {
  const undo = initPrefs();
  const media = osDark();
  const showOs = (): void => setTheme(media?.matches ? "dark" : "light", { save: false });
  const follow = (): void => {
    if (!savedTheme()) showOs();
  };
  if (themeMode() === "system") showOs();
  media?.addEventListener("change", follow);
  return () => {
    media?.removeEventListener("change", follow);
    undo();
  };
}
