// The app's addresses, in the hash so the app works wherever it is mounted
// (`/`, the site's `/app/`, a static file): `#/b/<slug>` a board,
// `#/b/<slug>/t/<ticket id>` a card, `#/b/<slug>/settings/<tab>` Settings.

export const SETTINGS_TABS = ["lanes", "appearance", "archive", "notes", "journal", "ai", "data"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export function isSettingsTab(value: unknown): value is SettingsTab {
  return typeof value === "string" && (SETTINGS_TABS as readonly string[]).includes(value);
}

export function normalizeSettingsTab(value: unknown): SettingsTab {
  return isSettingsTab(value) ? value : "lanes";
}

export interface Route {
  boardSlug: string;
  view: "board" | "ticket" | "settings";
  ticketId: string;
  tab: SettingsTab | "";
}

export const EMPTY_ROUTE: Route = Object.freeze({ boardSlug: "", view: "board", ticketId: "", tab: "" });

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The route a hash names, or null for none (`#`, `#/` or an address that isn't one). */
export function parseHash(hash: string): Route | null {
  const parts = hash.replace(/^#/, "").replace(/^\/+/, "").replace(/\/+$/, "").split("/").filter(Boolean);
  if (!parts.length) return null;
  const out: Route = { ...EMPTY_ROUTE };
  let i = 0;
  if (parts[0] === "b") {
    if (!parts[1]) return null;
    out.boardSlug = decodeSegment(parts[1]);
    i = 2;
  } else if (parts[0] !== "t" && parts[0] !== "settings") {
    return null;
  }
  const at = parts[i];
  const next = parts[i + 1];
  if (at === "t" && next) {
    out.view = "ticket";
    out.ticketId = decodeSegment(next);
  } else if (at === "settings") {
    out.view = "settings";
    const tab = next ? decodeSegment(next) : "";
    if (isSettingsTab(tab)) out.tab = tab;
  }
  return out;
}

export function buildHash({ boardSlug, view, ticketId, tab }: Route): string {
  const segs: string[] = [];
  if (boardSlug) segs.push("b", encodeURIComponent(boardSlug));
  if (view === "ticket" && ticketId) segs.push("t", encodeURIComponent(ticketId));
  else if (view === "settings") {
    segs.push("settings");
    if (tab) segs.push(tab);
  }
  return `#/${segs.join("/")}`;
}
