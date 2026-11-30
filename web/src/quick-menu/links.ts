/**
 * Quick menu: the rules for a Related Link, as data. The links themselves are
 * the board's, given by the app (the adapter's `links`); these are the checks
 * the editor makes before it sends a list, the same limits the app's server
 * holds a board's links to, and the words and mark a row shows.
 *
 * No DOM and no app imports, in @starlove/ui's shape. Nothing here (or in
 * anything that uses it) asks a link's site for anything: the mark of a link
 * is worked out from its address alone.
 */

export const MAX_LINKS = 24;
export const MAX_NAME = 60;
export const MAX_URL = 2000;

/** What a person typed, kept: a link with a name and an address that can be opened. */
export type Cleaned = { ok: true; name: string; url: string } | { ok: false; field: "name" | "url"; reason: string };

/** `scheme:` at the start, but not `host:8080`, which is a host and a port. */
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i;

/** The address as a URL when it can be opened from here (http or https), else the reason it can't. */
function parseAddress(typed: string): { url: URL; text: string } | { reason: string } {
  const text = typed.trim();
  if (!text) return { reason: "Add the address to open." };
  if (text.length > MAX_URL) return { reason: `Use at most ${MAX_URL} characters.` };
  const given = SCHEME.test(text) ? text : `https://${text.replace(/^\/\//, "")}`;
  let url: URL;
  try {
    url = new URL(given);
  } catch {
    return { reason: "That doesn't look like a web address." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { reason: "Only http and https addresses open from here." };
  if (!url.hostname) return { reason: "That doesn't look like a web address." };
  // The address as typed, unless it holds something a URL would rewrite (a space, a control character)
  // or lacks the slashes after its scheme: a page reads "https:example.com" as a path on its own site.
  return { url, text: /[\u0000-\u0020\u007f]/.test(given) || !/^https?:\/\//i.test(given) ? url.href : given };
}

/** A name and an address as the editor keeps them: trimmed, the scheme added, the name at most 60 characters. */
export function cleanLink(input: { name: string; url: string }): Cleaned {
  const name = input.name.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().replace(/\s+/g, " ");
  if (name.length > MAX_NAME) return { ok: false, field: "name", reason: `Use at most ${MAX_NAME} characters.` };
  const parsed = parseAddress(input.url);
  if ("reason" in parsed) return { ok: false, field: "url", reason: parsed.reason };
  return { ok: true, name: name || parsed.url.hostname.slice(0, MAX_NAME), url: parsed.text };
}

/** A new link's id: unused by `taken`. */
export function newLinkId(taken: Iterable<string>, random: () => number = Math.random): string {
  const used = new Set(taken);
  for (;;) {
    const id = `link-${Math.floor(random() * 36 ** 6).toString(36).padStart(6, "0")}`;
    if (!used.has(id)) return id;
  }
}

/** The text under a link's name: its address without the scheme or a trailing slash. */
export function addressWords(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

const isHostOf = (host: string, domain: string): boolean => host === domain || host.endsWith(`.${domain}`);

/** What marks a link before a known site's own mark is looked up (./brand-marks.ts): Nebula's glyph, or a planet whose colour comes from the host. */
export type LinkMark = { kind: "nebula" } | { kind: "planet"; host: string };

/** The mark for an address, from its host alone. `nebulaUrl` is the app's own Nebula address. */
export function markOf(url: string, nebulaUrl: string): LinkMark {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return { kind: "planet", host: url };
  }
  let nebula = "";
  try {
    nebula = new URL(nebulaUrl).hostname.toLowerCase();
  } catch {
    // no Nebula address: nothing wears the glyph
  }
  if (nebula && isHostOf(host, nebula)) return { kind: "nebula" };
  return { kind: "planet", host };
}
