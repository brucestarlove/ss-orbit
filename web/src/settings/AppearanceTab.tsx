// Settings > Appearance: the theme (the topbar's sun/moon button again),
// reduced theme motion, and the type: text size, the primary font, and a
// font per category. Theme and motion are @starlove/ui's preferences; the
// type is Orbit's own (font-preference.ts).

import { useState } from "react";
import type { CSSProperties } from "react";
import { useMotion, useTheme } from "@starlove/ui-react";
import { LABELS as THEME_LABELS, onPrefs } from "@starlove/ui/prefs";
import { toast } from "../ui/toast.ts";
import { Section } from "./parts.tsx";
import {
  FONT_IDS,
  FONT_OPTIONS,
  FONT_TARGET_IDS,
  FONT_TARGETS,
  SITE_FONT_OPTIONS,
  USER_SCALE_MAX,
  USER_SCALE_MIN,
  USER_SCALE_STEP,
  isFontId,
  setFontPreference,
  setSiteFont,
  setUserScale,
  storedFontPreferences
} from "./font-preference.ts";

function osPrefersReducedMotion(): boolean {
  try {
    return matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

// Twinkling starfield for the motion toggle. Stars shimmer (CSS) while motion
// is allowed and freeze when the button is pressed (reduced). Each star's
// delay staggers its animation so the field reads as alive, not pulsing in unison.
const MOTION_STARS = [
  { cx: 6, cy: 7, r: 1.1, d: "0s" },
  { cx: 17.5, cy: 6, r: 1.5, d: "0.5s" },
  { cx: 12, cy: 12, r: 1, d: "0.9s" },
  { cx: 7.5, cy: 17, r: 1.4, d: "0.25s" },
  { cx: 18, cy: 16.5, r: 1.1, d: "0.7s" }
];

export function AppearanceTab() {
  const theme = useTheme();
  const motion = useMotion();
  const dark = theme.resolved === "dark";
  const reduce = motion.resolved === "reduce";
  const sourceLabel = motion.mode === "system" ? `Using browser default (${osPrefersReducedMotion() ? "reduced motion" : "motion allowed"}).` : "Using your saved preference.";

  // @starlove/ui/prefs flips the theme on this same click (data-theme-toggle,
  // on the document, after this handler): say what it became once it has.
  const themeClicked = (): void => {
    const off = onPrefs(({ resolvedTheme }) => {
      off();
      toast.success(resolvedTheme === "dark" ? "Dark theme enabled" : "Light theme enabled");
    });
    setTimeout(off);
  };

  const motionClicked = (): void => {
    const next = !reduce;
    motion.setMode(next ? "reduce" : "full");
    toast.success(next ? "Theme motion reduced" : "Theme motion enabled");
  };

  return (
    <div className="settings-sheet">
      <Section id="appearanceTheme" title="Theme">
        <div className="settings-toggle">
          <button type="button" className="topbar-btn topbar-ctl-shrink" data-variant="theme" data-theme-toggle="" id="appearanceThemeToggle" aria-label={dark ? THEME_LABELS.toLight : THEME_LABELS.toDark} onClick={themeClicked}>
            <svg className="topbar-icon" data-icon="sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="5" />
              <path d="M12 1v2m0 18v2M4.2 4.2l1.4 1.4m12.8 12.8l1.4 1.4M1 12h2m18 0h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" />
            </svg>
            <svg className="topbar-icon" data-icon="moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
            </svg>
          </button>
          <span className="settings-toggle-text">
            <span className="settings-row-title" id="appearanceThemeLabel">
              {dark ? "Dark" : "Light"}
            </span>
            <span className="description">Tap to switch between the light and dark theme used across the app.</span>
          </span>
        </div>
      </Section>
      <Section id="appearanceMotion" title="Motion">
        <div className="settings-toggle">
          <button type="button" className="topbar-btn topbar-ctl-shrink motion-toggle" data-variant="theme" id="appearanceMotionToggle" aria-pressed={reduce} aria-label="Toggle reduced theme motion" onClick={motionClicked}>
            <svg className="topbar-icon motion-icon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true">
              {MOTION_STARS.map((s) => (
                <circle key={`${s.cx}:${s.cy}`} className="motion-star" cx={s.cx} cy={s.cy} r={s.r} style={{ animationDelay: s.d }} />
              ))}
            </svg>
          </button>
          <span className="settings-toggle-text">
            <span className="settings-row-title">Reduce theme motion</span>
            <span className="description">Turns off the animated starfield, meteors, and theme animations. {sourceLabel}</span>
          </span>
        </div>
      </Section>
      <TypeSection />
    </div>
  );
}

/** ss-ui's slider paints its fill from --value (0 to 100), set from min, max and value. */
function sliderFill(value: number): CSSProperties & { "--value": string } {
  const span = USER_SCALE_MAX - USER_SCALE_MIN;
  const pct = span <= 0 ? 0 : ((value - USER_SCALE_MIN) / span) * 100;
  return { "--value": String(pct) };
}

function TypeSection() {
  // Seeded from what's saved once; each control saves and shows its choice.
  const [prefs, setPrefs] = useState(storedFontPreferences);

  return (
    <Section id="appearanceType" title="Type">
      <div className="settings-slider-row">
        <span className="control-field-label">Text size</span>
        <input
          type="range"
          className="slider"
          id="fontScaleSlider"
          min={USER_SCALE_MIN}
          max={USER_SCALE_MAX}
          step={USER_SCALE_STEP}
          value={prefs.userScale}
          aria-label="Text size"
          style={sliderFill(prefs.userScale)}
          onChange={(event) => setPrefs(setUserScale(event.currentTarget.value))}
        />
        <output id="fontScaleValue" className="control-value">
          {Math.round(prefs.userScale * 100)}%
        </output>
      </div>
      <div className="sheet-fields">
        <label className="control-field">
          <span className="control-field-label">Primary font</span>
          <select
            className="select-chevron-field"
            id="siteFontSelect"
            value={prefs.site}
            onChange={(event) => {
              const id = event.currentTarget.value;
              if (!isFontId(id)) return;
              // A primary font resets every category to it.
              const next = setSiteFont(id);
              setPrefs(next);
              toast.success(`Primary font: ${FONT_OPTIONS[next.site].label}`);
            }}
          >
            {SITE_FONT_OPTIONS.map((id) => (
              <option key={id} value={id}>
                {FONT_OPTIONS[id].label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="sheet-fields">
        <div className="control-grid">
          {FONT_TARGET_IDS.map((target) => (
            <label key={target} className="control-field">
              <span className="control-field-label">{FONT_TARGETS[target].label}</span>
              <select
                className="select-chevron-field"
                data-font-target={target}
                value={prefs[target]}
                onChange={(event) => {
                  const id = event.currentTarget.value;
                  if (isFontId(id)) setPrefs(setFontPreference(target, id));
                }}
              >
                {FONT_IDS.map((id) => (
                  <option key={id} value={id}>
                    {FONT_OPTIONS[id].label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </div>
    </Section>
  );
}
