/**
 * Which attachments Orbit shows as images, apart from the rest of the core
 * so a client (the HTTP client, an object URL) can ask without loading it.
 */

/**
 * The image types Orbit shows: raster formats a browser draws without running
 * anything. An SVG can carry script, so Orbit neither takes a new one nor
 * shows an old one; see `storedImageType` in `files.ts`.
 */
export const IMAGE_EXTENSIONS = new Map([
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/gif", ".gif"],
  ["image/webp", ".webp"],
  ["image/avif", ".avif"]
]);

const TYPE_NAMES = new Map([
  ["image/svg+xml", "SVG"],
  ["image/bmp", "BMP"],
  ["image/x-ms-bmp", "BMP"],
  ["image/tiff", "TIFF"],
  ["image/heic", "HEIC"],
  ["image/x-icon", "ICO"],
  ["image/vnd.microsoft.icon", "ICO"]
]);

/** What an upload of another type is told, naming the type it sent (`mime`, already lowercased, without parameters). */
export function unsupportedTypeMessage(mime: string): string {
  const named = TYPE_NAMES.get(mime) ?? (/^[a-z0-9][a-z0-9.+-]{0,60}\/[a-z0-9][a-z0-9.+-]{0,60}$/.test(mime) ? mime : mime ? "that type" : "a file without a type");
  return `Orbit takes PNG, JPEG, GIF, WebP and AVIF images, not ${named}.`;
}

/** What a file Orbit won't show is stored and served as: bytes to download, never a page. */
export const DOWNLOAD_TYPE = "application/octet-stream";

/** True for a type Orbit shows as an image; any other attachment is a file to download. */
export function isShownImage(mime: string): boolean {
  return IMAGE_EXTENSIONS.has(mime);
}
