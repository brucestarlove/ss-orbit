// Quick menu: the sun/moon button in the title bar. It is ss-ui's theme toggle
// (components/theme-toggle): @starlove/ui/prefs flips the theme on a click on any
// [data-theme-toggle] at the document, so the menu stays open, focus stays here and
// the menu's colours follow at once. prefs names only the buttons present when it
// started, so this one names itself, as Settings, Appearance does.

import { useSyncExternalStore } from "react";
import { LABELS, onPrefs, resolvedTheme } from "@starlove/ui/prefs";
import { QM } from "./parts.tsx";

const subscribe = (change: () => void): (() => void) => onPrefs(() => change());

export function ThemeButton({ announce }: { announce: (words: string) => void }) {
  const dark = useSyncExternalStore(subscribe, resolvedTheme) === "dark";
  // The click is flipped by prefs after this handler: say what it became once it has.
  const clicked = (): void => {
    const off = onPrefs(({ resolvedTheme: now }) => {
      off();
      announce(now === "dark" ? "Dark theme" : "Light theme");
    });
    setTimeout(off);
  };
  return (
    <button {...QM} className="topbar-btn qm-theme-btn" data-variant="theme" data-theme-toggle="" data-fk="theme" aria-label={dark ? LABELS.toLight : LABELS.toDark} onClick={clicked}>
      <svg className="topbar-icon" data-icon="sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="5" />
        <path d="M12 1v2m0 18v2M4.2 4.2l1.4 1.4m12.8 12.8l1.4 1.4M1 12h2m18 0h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" />
      </svg>
      <svg className="topbar-icon" data-icon="moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
      </svg>
    </button>
  );
}
