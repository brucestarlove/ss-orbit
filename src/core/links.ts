/**
 * What a board's links may hold, checked where a list comes in from outside.
 * Two modes: strict for a person's own change, where anything wrong is
 * refused with a message naming the link and its fault, and lenient for an
 * import, where a bad link is dropped and the rest kept, so one odd entry
 * never stops a file.
 *
 * The list is shown in people's menus and opened in their browsers, so only
 * http and https addresses are kept: never `javascript:`, `data:` or a
 * relative address. Each address is kept as typed (trimmed), never rewritten
 * by the URL parser.
 *
 * Its own module, loaded only when a list is checked: the board's first paint
 * never pays for it. It imports nothing but types, so loading it on demand
 * splits no module the first load already has into a chunk of its own.
 */

import type { BoardLink } from "./model.ts";

export const MAX_LINKS = 24;
export const MAX_LINK_NAME = 60;
export const MAX_LINK_URL = 2000;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A link's own fault in plain words, after "Link n", or the link as it is kept. */
function checked(entry: unknown): string | Omit<BoardLink, "id"> {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return "isn't a name and an address";
  const { name, url } = entry as { name?: unknown; url?: unknown };
  if (typeof name !== "string" || !name.trim()) return "needs a name";
  if (name.trim().length > MAX_LINK_NAME) return `has a name longer than ${String(MAX_LINK_NAME)} characters`;
  if (typeof url !== "string" || !url.trim()) return "needs an address";
  const address = url.trim();
  if (address.length > MAX_LINK_URL) return "has an address longer than 2,000 characters";
  let protocol: string;
  try {
    protocol = new URL(address).protocol;
  } catch {
    return "needs a whole web address (one that starts with https://)";
  }
  // The slashes too: a page reads "https:example.com" as a path on its own site.
  if ((protocol !== "http:" && protocol !== "https:") || !/^https?:\/\//i.test(address)) {
    return "needs an address starting with http:// or https://";
  }
  return { name: name.trim(), url: address };
}

const idOf = (entry: unknown): string | null => {
  const id = (entry as { id?: unknown }).id;
  return typeof id === "string" && SAFE_ID.test(id) ? id : null;
};

/**
 * A list a person sent, as the board keeps it (null stays null: never
 * changed), or what is wrong with it in plain words (the caller refuses the
 * whole list with `invalid_board_links`). A link without a usable id gets a
 * new one.
 */
export function strictLinks(value: unknown, newId: () => string): BoardLink[] | null | { fault: string } {
  if (value === null) return null;
  if (!Array.isArray(value)) return { fault: "Send the links as a list, or null to go back to the default." };
  if (value.length > MAX_LINKS) return { fault: `A board keeps at most ${String(MAX_LINKS)} links; this list has ${String(value.length)}.` };
  const kept: BoardLink[] = [];
  const seen = new Map<string, number>();
  for (const [index, entry] of (value as unknown[]).entries()) {
    const position = index + 1;
    const link = checked(entry);
    if (typeof link === "string") return { fault: `Link ${String(position)} ${link}.` };
    const given = idOf(entry);
    if (given !== null) {
      const first = seen.get(given);
      if (first !== undefined) return { fault: `Links ${String(first)} and ${String(position)} have the same id.` };
      seen.set(given, position);
    }
    kept.push({ id: given ?? newId(), ...link });
  }
  return kept;
}

/**
 * A list as storage holds it, read back: the links that still pass every
 * check with an id of their own, never a new id (a read must give the same
 * list each time). Anything that isn't a list is null. For a store whose
 * file someone else could have written.
 */
export function storedLinks(value: unknown): BoardLink[] | null {
  if (!Array.isArray(value)) return null;
  const kept: BoardLink[] = [];
  for (const entry of value as unknown[]) {
    const link = checked(entry);
    const id = typeof link === "string" ? null : idOf(entry);
    if (typeof link === "string" || id === null || kept.some((other) => other.id === id) || kept.length >= MAX_LINKS) continue;
    kept.push({ id, ...link });
  }
  return kept;
}

/**
 * A list an import brought: its good links, at most 24, each with an id of
 * its own (a missing, bad or repeated id gets a new one). Anything that isn't
 * a list is null, as if the file said nothing.
 */
export function lenientLinks(value: unknown, newId: () => string): BoardLink[] | null {
  if (!Array.isArray(value)) return null;
  const kept: BoardLink[] = [];
  const ids = new Set<string>();
  for (const entry of value as unknown[]) {
    if (kept.length >= MAX_LINKS) break;
    const link = checked(entry);
    if (typeof link === "string") continue;
    const given = idOf(entry);
    const id = given !== null && !ids.has(given) ? given : newId();
    ids.add(id);
    kept.push({ id, ...link });
  }
  return kept;
}
