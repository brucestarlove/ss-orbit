// The type controls' preferences: the primary font, a font per category
// (headings, controls, labels, badges) and a text size, saved under
// orbit_font_preferences. index.html's pre-paint script applies the saved
// ones before the first frame, so the key and its shape stay as they are:
// { control, heading, label, badge, site, userScale }.

export const FONT_STORAGE_KEY = "orbit_font_preferences";
export const FONT_CHANGE_EVENT = "orbit:font-preference-change";

// Mona Sans, Starscape's own type, is the default for the site and every
// category. The site font drives global font metrics such as size, spacing,
// and line-height.
export const DEFAULT_SITE_FONT = "monaSans";
const DEFAULT_USER_SCALE = 1;
export const USER_SCALE_MIN = 0.85;
export const USER_SCALE_MAX = 1.3;
export const USER_SCALE_STEP = 0.05;

export const FONT_OPTIONS = {
  monaSans: { label: "Mona Sans", stack: '"Orbit Mona Sans", "Mona Sans", system-ui, "Segoe UI Variable", "Segoe UI", Arial, sans-serif' },
  inter: { label: "Inter", stack: '"Orbit Inter", "Inter", "Segoe UI Variable", "Segoe UI", Arial, sans-serif' },
  openSans: { label: "Open Sans", stack: '"Orbit Open Sans", "Open Sans", "Segoe UI Variable", "Segoe UI", Arial, sans-serif' },
  jetBrainsMono: { label: "JetBrains Mono", stack: '"Orbit JetBrains Mono", "JetBrains Mono", "Cascadia Mono", "SFMono-Regular", Consolas, monospace' },
  chakraPetch: { label: "Chakra Petch", stack: '"Orbit Chakra Petch", "Chakra Petch", "Segoe UI Variable", "Segoe UI", Arial, sans-serif' },
  orbitron: { label: "Orbitron", stack: '"Orbit Orbitron", "Orbitron", "Segoe UI Variable", "Segoe UI", Arial, sans-serif' },
  rajdhani: { label: "Rajdhani", stack: '"Orbit Rajdhani", "Rajdhani", "Segoe UI Variable", "Segoe UI", Arial, sans-serif' },
  runescapeUF: { label: "Runescape UF", stack: '"Orbit Runescape UF", "Cascadia Mono", monospace' },
  openRing: { label: "Open Ring", stack: '"Orbit Open Ring", "Segoe UI Variable", "Segoe UI", Arial, sans-serif' }
} as const;

export type FontId = keyof typeof FONT_OPTIONS;
export const FONT_IDS = Object.keys(FONT_OPTIONS) as FontId[];

export const SITE_FONT_OPTIONS: readonly FontId[] = ["monaSans", "inter", "openSans", "jetBrainsMono", "chakraPetch", "orbitron", "rajdhani", "runescapeUF", "openRing"];

// Per-category overrides shown in the Appearance grid. Body text is not a
// target: it always follows the primary font (`site`), so it drives
// --orbit-font-body directly in applyFontPreferences instead.
export const FONT_TARGETS = {
  heading: { label: "Headings", cssVar: "--orbit-font-heading", dataAttr: "data-font-heading" },
  control: { label: "Controls", cssVar: "--orbit-font-control", dataAttr: "data-font-control" },
  label: { label: "Labels", cssVar: "--orbit-font-label", dataAttr: "data-font-label" },
  badge: { label: "Badges", cssVar: "--orbit-font-badge", dataAttr: "data-font-badge" }
} as const;

export type FontTarget = keyof typeof FONT_TARGETS;
export const FONT_TARGET_IDS = Object.keys(FONT_TARGETS) as FontTarget[];

export type FontPreferences = Record<FontTarget, FontId> & { site: FontId; userScale: number };

const DEFAULT_FONT_PREFERENCES: FontPreferences = {
  control: DEFAULT_SITE_FONT,
  heading: DEFAULT_SITE_FONT,
  label: DEFAULT_SITE_FONT,
  badge: DEFAULT_SITE_FONT,
  // Primary font: drives body text and the default for every override category.
  site: DEFAULT_SITE_FONT,
  // User size slider multiplier (drives --type-user-scale).
  userScale: DEFAULT_USER_SCALE
};

export function isFontId(value: unknown): value is FontId {
  return typeof value === "string" && Object.hasOwn(FONT_OPTIONS, value);
}

export function isFontTarget(value: unknown): value is FontTarget {
  return typeof value === "string" && Object.hasOwn(FONT_TARGETS, value);
}

function clampUserScale(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_USER_SCALE;
  return Math.min(USER_SCALE_MAX, Math.max(USER_SCALE_MIN, number));
}

// The defaults before Mona Sans. Every change in Appearance saved all five,
// so a browser holding exactly these never chose them: it reads as unset and
// gets today's defaults (its size stays). index.html's pre-paint script
// carries the same check.
const OLD_DEFAULTS: Record<string, string> = { site: "inter", heading: "orbitron", control: "inter", label: "inter", badge: "orbitron" };

function isOldDefaults(input: Record<string, unknown>): boolean {
  return Object.entries(OLD_DEFAULTS).every(([key, id]) => input[key] === id);
}

function normalizeFontPreferences(value: unknown): FontPreferences {
  const input: Record<string, unknown> = value && typeof value === "object" ? { ...value } : {};
  if (isOldDefaults(input)) {
    const normalized: FontPreferences = { ...DEFAULT_FONT_PREFERENCES };
    if (input.userScale !== undefined) normalized.userScale = clampUserScale(input.userScale);
    return normalized;
  }
  const normalized: FontPreferences = { ...DEFAULT_FONT_PREFERENCES };
  const explicit = new Set<FontTarget>();
  for (const key of FONT_TARGET_IDS) {
    const chosen = input[key];
    if (isFontId(chosen)) {
      normalized[key] = chosen;
      explicit.add(key);
    }
  }
  // Before "control" had its name, the same choice was saved as "ui".
  const legacyControl = input.ui;
  if (!explicit.has("control") && isFontId(legacyControl)) normalized.control = legacyControl;
  if (isFontId(input.site)) normalized.site = input.site;
  if (input.userScale !== undefined) normalized.userScale = clampUserScale(input.userScale);
  // Before the split, one "label" target drove both categories. Preserve a
  // customized label choice for badges unless badge was saved separately.
  if (!Object.hasOwn(input, "badge") && Object.hasOwn(input, "label") && input.label !== "inter") {
    normalized.badge = normalized.label;
  }
  return normalized;
}

export function storedFontPreferences(): FontPreferences {
  try {
    const raw = localStorage.getItem(FONT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FONT_PREFERENCES };
    return normalizeFontPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_FONT_PREFERENCES };
  }
}

function applyFontPreferences(preferences: FontPreferences): void {
  const root = document.documentElement;
  for (const target of FONT_TARGET_IDS) {
    const config = FONT_TARGETS[target];
    const optionId = preferences[target];
    root.style.setProperty(config.cssVar, FONT_OPTIONS[optionId].stack);
    root.setAttribute(config.dataAttr, optionId);
  }
  // Body text (paragraphs, card titles, long-form prose, editors) always tracks
  // the primary font rather than being an independent category.
  root.style.setProperty("--orbit-font-body", FONT_OPTIONS[preferences.site].stack);
  // The only size lever is the Appearance slider; font family no longer changes size.
  root.style.setProperty("--type-user-scale", String(preferences.userScale));
  root.setAttribute("data-font-site", preferences.site);
}

function setFontPreferences(preferences: FontPreferences): FontPreferences {
  const normalized = normalizeFontPreferences(preferences);
  try {
    localStorage.setItem(FONT_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Blocked storage: the choice lasts this visit.
  }
  applyFontPreferences(normalized);
  dispatchEvent(new CustomEvent(FONT_CHANGE_EVENT, { detail: { preferences: normalized } }));
  return normalized;
}

export function setFontPreference(target: FontTarget, optionId: FontId): FontPreferences {
  return setFontPreferences({ ...storedFontPreferences(), [target]: optionId });
}

/** Swaps the whole site to a primary font: every category follows it; overrides can be set again after. */
export function setSiteFont(optionId: FontId): FontPreferences {
  const next = { ...storedFontPreferences(), site: optionId };
  for (const target of FONT_TARGET_IDS) next[target] = optionId;
  return setFontPreferences(next);
}

export function setUserScale(value: unknown): FontPreferences {
  return setFontPreferences({ ...storedFontPreferences(), userScale: clampUserScale(value) });
}
