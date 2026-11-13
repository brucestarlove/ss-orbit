// The app page's Content-Security-Policy, one text for both editions: the
// full edition's server sends it from dist/full/csp.txt (build.mjs writes
// it), and the browser edition's Worker from _headers
// (scripts/cloudflare-assets.mjs fills it in). The page's two inline scripts
// (the font preferences before first paint, and the splash) are allowed by
// their hashes, so nothing else inline runs, and a document the page opens
// from a blob: URL inherits the same policy (a blob: address opened in a tab
// the page didn't open inherits nothing: there no blob the app makes being a
// page is the defence, src/client/object-url.ts).
import { createHash } from 'node:crypto'

/** The sha256 source of each inline script in `html`, in order: `'sha256-...'`. */
export function inlineScriptHashes(html) {
  const hashes = []
  for (const [, attrs, body] of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/\ssrc=/.test(attrs)) continue
    hashes.push(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`)
  }
  return hashes
}

/** The policy for a page whose inline scripts hash to `hashes`. */
export function pagePolicy(hashes) {
  return [
    "default-src 'self'",
    `script-src 'self'${hashes.map((hash) => ` ${hash}`).join('')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ')
}

/** The policy for the page `html`. */
export function policyForPage(html) {
  return pagePolicy(inlineScriptHashes(html))
}
