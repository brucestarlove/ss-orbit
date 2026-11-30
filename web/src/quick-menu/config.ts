/**
 * Quick menu: the config both apps read, version 1, and this browser's
 * dismissals.
 *
 * No DOM and no app imports, in @starlove/ui's shape: it moves into ss-ui
 * with the menu when Nebula takes it. Storage is passed in (anything with
 * getItem and setItem, such as localStorage), so it tests without a browser.
 *
 * Rules for every app that reads the config:
 * - keep every field you don't understand when writing back (unknown top-level
 *   fields, unknown sections where they stand, other apps' and places' pins);
 * - additive changes stay version 1; a breaking change is version 2;
 * - an app that meets a version newer than it knows shows its defaults and
 *   never writes, so it can't clobber the newer copy.
 *
 * Section ids are stored names, never titles: `pinned` is shown as Pinned
 * Boards, `recent` as Recent Boards, and `nebula` as Related Links. The links
 * section began as one fixed Nebula row, and every saved arrangement already
 * names it `nebula`, so the id stays and only the words changed.
 */

export const CONFIG_KEY = "starscape.quickMenu.config";
export const DISMISSED_KEY = "starscape.quickMenu.dismissed";
export const VERSION = 1;

export type SectionId = "sessions" | "pinned" | "nebula" | "recent";
export type Column = 1 | 2 | 3;

/** A section as this app shows it; fields another app added ride along. */
export interface Section {
  [field: string]: unknown;
  id: SectionId;
  visible: boolean;
  column: Column;
}

/** The stored document. Entries this app doesn't know stay `unknown` and are kept as they are. */
export interface ConfigDoc {
  [field: string]: unknown;
  version: number;
  sections: unknown[] | null;
  pins: unknown[];
}

/** Where a pin belongs: the app, its place, and the board's slug. */
export interface PinTarget {
  app: string;
  place: string;
  board: string;
}

/** A dismissed session: its id and its state when it was dismissed. */
export interface Dismissal {
  id: string;
  state: string | null;
}

/** localStorage, or anything with its two methods; null when there is none. */
export type ConfigStorage = Pick<Storage, "getItem" | "setItem"> | null;

/** The sections this app shows in its default arrangement (`sections: null`). */
const DEFAULT_SECTIONS: readonly Section[] = [
  { id: "sessions", visible: true, column: 1 },
  { id: "pinned", visible: true, column: 2 },
  { id: "recent", visible: true, column: 2 },
  { id: "nebula", visible: true, column: 3 }
];

/**
 * The default before the boards moved to one column. A saved arrangement
 * that is exactly this, written by an earlier build that saved its default
 * whole, was never the person's own choice, so it shows as today's default.
 * Any other saved arrangement is theirs, and sections it lacks take their
 * place from this list, as they always did.
 */
const EARLIER_DEFAULT: readonly Section[] = [
  { id: "sessions", visible: true, column: 1 },
  { id: "pinned", visible: true, column: 2 },
  { id: "nebula", visible: true, column: 2 },
  { id: "recent", visible: true, column: 3 }
];

const isKnown = (value: unknown): value is SectionId => DEFAULT_SECTIONS.some((s) => s.id === value);
const isColumn = (value: unknown): value is Column => value === 1 || value === 2 || value === 3;
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const asArray = (value: unknown): unknown[] | null => (Array.isArray(value) ? (value as unknown[]) : null);

/** Exactly the earlier default: its four ids in order, its columns, all visible, and no other field or entry. */
function isEarlierDefault(stored: unknown[]): boolean {
  if (stored.length !== EARLIER_DEFAULT.length) return false;
  return EARLIER_DEFAULT.every((want, i) => {
    const entry = stored[i];
    if (!isObject(entry)) return false;
    const keys = Object.keys(entry);
    return keys.length === 3 && entry.id === want.id && entry.visible === true && entry.column === want.column;
  });
}

export function defaultSections(): Section[] {
  return DEFAULT_SECTIONS.map((s) => ({ ...s }));
}

function freshDoc(): ConfigDoc {
  return { version: VERSION, updatedAt: null, style: "columns", sections: null, pins: [] };
}

function readRaw(storage: ConfigStorage, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null; // storage blocked: nothing is saved
  }
}

function writeRaw(storage: ConfigStorage, key: string, value: unknown): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // private mode or full: the change lasts this page only
  }
}

function parse(text: string | null): unknown {
  try {
    return JSON.parse(text ?? "null") as unknown;
  } catch {
    return null;
  }
}

/**
 * The stored document, or a fresh default one. `writable` is false when the
 * stored copy is from a newer version: show `doc` (defaults) and never save.
 */
export function readConfig(storage: ConfigStorage): { doc: ConfigDoc; writable: boolean } {
  const parsed = parse(readRaw(storage, CONFIG_KEY));
  if (!isObject(parsed) || typeof parsed.version !== "number") return { doc: freshDoc(), writable: true };
  if (parsed.version > VERSION) return { doc: freshDoc(), writable: false };
  if (parsed.version !== VERSION) return { doc: freshDoc(), writable: true };
  const doc: ConfigDoc = { ...parsed, version: parsed.version, pins: asArray(parsed.pins) ?? [], sections: asArray(parsed.sections) };
  if (!("style" in doc)) doc.style = "columns";
  return { doc, writable: true };
}

/**
 * Applies `change(doc)` to a fresh read and saves it, so another tab's change
 * since this page read the config isn't lost. `ok` is false (and nothing is
 * written) when the stored copy is newer or storage refuses.
 */
export function updateConfig(storage: ConfigStorage, change: (doc: ConfigDoc) => ConfigDoc, nowIso = new Date().toISOString()): { ok: boolean; doc: ConfigDoc } {
  const { doc, writable } = readConfig(storage);
  const next: ConfigDoc = { ...change(doc), updatedAt: nowIso };
  if (!writable) return { ok: false, doc: next };
  return { ok: writeRaw(storage, CONFIG_KEY, next), doc: next };
}

/**
 * The sections to show, in order: the stored arrangement's known sections
 * (each a copy, unknown fields kept), then any known section it lacks, with
 * its default. Unknown ids stay in the document and aren't shown. The
 * earlier default, stored whole, shows as today's; nothing is rewritten
 * until the person changes the arrangement.
 */
export function sectionsOf(doc: ConfigDoc): Section[] {
  if (!Array.isArray(doc.sections) || isEarlierDefault(doc.sections)) return defaultSections();
  const seen = new Set<SectionId>();
  const out: Section[] = [];
  for (const entry of doc.sections) {
    if (!isObject(entry)) continue;
    const id = entry.id;
    if (!isKnown(id) || seen.has(id)) continue;
    seen.add(id);
    const fallback = EARLIER_DEFAULT.find((s) => s.id === id)?.column ?? 1;
    out.push({ ...entry, id, visible: entry.visible !== false, column: isColumn(entry.column) ? entry.column : fallback });
  }
  for (const s of EARLIER_DEFAULT) if (!seen.has(s.id)) out.push({ ...s });
  return out;
}

/** The document with this app's sections in `ordered`'s order; unknown entries keep their slots. */
export function withSections(doc: ConfigDoc, ordered: Section[]): ConfigDoc {
  const queue = ordered.map((s) => ({ ...s }));
  const out: unknown[] = [];
  for (const entry of doc.sections ?? []) {
    if (isObject(entry) && isKnown(entry.id)) {
      const next = queue.shift();
      if (next) out.push(next);
    } else {
      out.push(entry);
    }
  }
  out.push(...queue);
  return { ...doc, sections: out };
}

const pinMatches = (pin: unknown, { app, place, board }: PinTarget): boolean => isObject(pin) && pin.app === app && pin.place === place && pin.board === board;

/** This app and place's pinned boards, in pin order. */
export function pinsOf(doc: ConfigDoc, { app, place }: { app: string; place: string }): string[] {
  const out: string[] = [];
  for (const p of doc.pins) if (isObject(p) && p.app === app && p.place === place && typeof p.board === "string") out.push(p.board);
  return out;
}

/** Pins or unpins one board; every other pin stays as it was. */
export function togglePin(doc: ConfigDoc, pin: PinTarget): ConfigDoc {
  const pins = doc.pins;
  const next = pins.some((p) => pinMatches(p, pin)) ? pins.filter((p) => !pinMatches(p, pin)) : [...pins, { app: pin.app, place: pin.place, board: pin.board }];
  return { ...doc, pins: next };
}

// ---- dismissals: this browser only, never in the config ----

export function readDismissed(storage: ConfigStorage): Dismissal[] {
  const parsed = asArray(parse(readRaw(storage, DISMISSED_KEY) ?? "[]"));
  if (!parsed) return [];
  const out: Dismissal[] = [];
  for (const d of parsed) {
    if (typeof d === "string") out.push({ id: d, state: null });
    else if (isObject(d) && typeof d.id === "string") out.push({ id: d.id, state: typeof d.state === "string" ? d.state : null });
  }
  return out;
}

/**
 * Hidden while dismissed, unless it now waits for you and didn't when it was
 * dismissed: a question is the one thing that should come back.
 */
export function isDismissed(list: Dismissal[], session: { id: string; state: string }): boolean {
  const entry = list.find((d) => d.id === session.id);
  if (!entry) return false;
  return !(session.state === "waiting" && entry.state !== "waiting");
}

export function dismissSession(storage: ConfigStorage, session: { id: string; state?: string | null }): Dismissal[] {
  const list = readDismissed(storage).filter((d) => d.id !== session.id);
  list.push({ id: session.id, state: session.state ?? null });
  writeRaw(storage, DISMISSED_KEY, list);
  return list;
}

export function undismissSession(storage: ConfigStorage, id: string): Dismissal[] {
  const list = readDismissed(storage).filter((d) => d.id !== id);
  writeRaw(storage, DISMISSED_KEY, list);
  return list;
}

export function clearDismissed(storage: ConfigStorage): Dismissal[] {
  writeRaw(storage, DISMISSED_KEY, []);
  return [];
}

/** Forgets dismissals of sessions no longer in the feed (it keeps 2 hours). */
export function pruneDismissed(storage: ConfigStorage, sessions: { id: string }[]): Dismissal[] {
  const live = new Set(sessions.map((s) => s.id));
  const before = readDismissed(storage);
  const list = before.filter((d) => live.has(d.id));
  if (list.length !== before.length) writeRaw(storage, DISMISSED_KEY, list);
  return list;
}
