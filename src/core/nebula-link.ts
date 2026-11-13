/**
 * A card's optional link to a Nebula file or folder. Orbit keeps the address
 * people paste when it is a plain web link: http or https, no user name or
 * password, no spaces or control characters, at most 2,048 characters. Any
 * host is allowed, since a Nebula can live on your own server or tailnet as
 * well as at nebula.starscape.app. An empty value clears the link.
 *
 * The web app imports it from here (web/src/card/).
 */

import { OrbitError } from "./errors.ts";
import { asText } from "./text.ts";

export const NEBULA_URL_MAX = 2048;

/** The normalized link, "" for none, or null when Orbit wouldn't keep it. */
export function parseNebulaUrl(value: unknown): string | null {
  const text = asText(value ?? "").trim();
  if (!text) return "";
   
  if (text.length > NEBULA_URL_MAX || /[\s\u0000-\u001f\u007f]/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || !url.hostname) return null;
  return url.href.length > NEBULA_URL_MAX ? null : url.href;
}

/** The link to store ("" clears it), or `invalid_nebula_url`. */
export function normalizeNebulaUrl(value: unknown): string {
  const kept = parseNebulaUrl(value);
  if (kept === null) throw new OrbitError("invalid_nebula_url");
  return kept;
}
