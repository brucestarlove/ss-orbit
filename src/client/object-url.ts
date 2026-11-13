import { DOWNLOAD_TYPE, isShownImage } from "../core/image-types.ts";
import type { ImageUrl } from "./types.ts";

/**
 * Bytes as an object URL, which `release()` revokes (once). A `blob:` URL
 * runs in the page's own origin, so only a type Orbit shows as an image keeps
 * its type; anything else (an SVG, which can carry script) becomes bytes to
 * download, which a browser never renders as a page.
 */
export function objectUrl(bytes: Uint8Array, type: string): ImageUrl {
  const safe = isShownImage((type.split(";")[0] ?? "").trim().toLowerCase()) ? type : DOWNLOAD_TYPE;
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: safe }));
  let released = false;
  return {
    url,
    release() {
      if (released) return;
      released = true;
      URL.revokeObjectURL(url);
    }
  };
}
