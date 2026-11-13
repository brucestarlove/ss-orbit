#!/usr/bin/env node
// orbit.starscape.app runs on Cloudflare Workers static assets, which read
// headers from a _headers file in the assets directory. vercel.json stays the
// one source of headers and rewrites; this writes _headers and _redirects from
// it, after `npm run build:vercel`.
// A rule it can't translate exactly stops the build rather than going missing.
//
//   node scripts/cloudflare-assets.mjs [dir]     dir defaults to dist/site
//
// - '/(.*)' becomes '/*', and '/x/(.*)' becomes '/x/*'.
// - Any other pattern (an extension list) becomes one exact rule per built file
//   it matches, so it means on Cloudflare what it meant on Vercel.
// - A rewrite whose source is a built file (or a clean URL of one) is left out:
//   on Vercel a file always won over a rewrite.
// - A header value `{page-policy:/app/index.html}` becomes that built page's
//   Content-Security-Policy, its inline scripts allowed by hash
//   (scripts/page-policy.mjs), so the policy follows the page as built.
// - Cloudflare joins a header two matching rules set; Vercel took the last.
//   That is refused, except for a Content-Security-Policy whose broader rule's
//   directives all appear, the same, in the narrower one: a browser enforces
//   every policy of a joined header, which then means the narrower one.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { policyForPage } from './page-policy.mjs'

const BANNER = '# Generated from vercel.json by scripts/cloudflare-assets.mjs. Edit vercel.json instead.'
const SEGMENTS = '((?:/[A-Za-z0-9._~-]+)+)'

function untranslatable(what) {
  return new Error(`cloudflare-assets: can't translate ${what}`)
}

export function builtFiles(dir) {
  const out = []
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name)
      if (statSync(full).isDirectory()) walk(full)
      else out.push('/' + relative(dir, full).split(sep).join('/'))
    }
  }
  walk(dir)
  return out.sort()
}

/** The Cloudflare paths a vercel.json header source covers. */
export function headerPaths(source, files) {
  if (source === '/(.*)') return ['/*']
  const prefix = new RegExp(`^${SEGMENTS}/\\(\\.\\*\\)$`).exec(source)
  if (prefix) return [`${prefix[1]}/*`]
  if (new RegExp(`^${SEGMENTS}$`).test(source)) return [source]
  // Vercel reads the source as a regular expression anchored at both ends.
  if (!/^\/[A-Za-z0-9/._~()|*\\-]+$/.test(source)) throw untranslatable(`the header source ${source}`)
  const re = new RegExp(`^${source}$`)
  const matched = files.filter((f) => re.test(f))
  if (matched.length === 0) throw untranslatable(`${source}, which matches no built file`)
  return matched
}

const POLICY_TOKEN = /^\{page-policy:(\/[A-Za-z0-9._~/-]+)\}$/

/** A CSP's directives, by name. */
const directives = (value) => new Map(value.split(';').map((part) => part.trim()).filter(Boolean).map((part) => [part.split(/\s+/)[0].toLowerCase(), part.replace(/\s+/g, ' ')]))

/** True when joining `broad` to `narrow` enforces exactly `narrow`: each of broad's directives is in narrow, the same. */
function policyCovers(narrow, broad) {
  const mine = directives(narrow)
  return [...directives(broad)].every(([name, text]) => mine.get(name) === text)
}

/**
 * vercel.json's headers as Cloudflare's _headers. `read(path)` reads a built
 * file (for `{page-policy:...}`); without it such a value is refused.
 */
export function cloudflareHeaders(config, files, read) {
  const blocks = new Map()
  for (const rule of config.headers ?? []) {
    for (const path of headerPaths(rule.source, files)) {
      if (path.split('*').length > 2) throw untranslatable(`${path}: Cloudflare skips a rule with two splats`)
      const lines = blocks.get(path) ?? []
      for (const { key, value } of rule.headers) {
        if (!value) throw untranslatable(`an empty ${key} on ${rule.source}`)
        const page = POLICY_TOKEN.exec(value)
        if (page && (!read || !files.includes(page[1]))) throw untranslatable(`${value}: no built ${page[1]} to read`)
        lines.push(`  ${key}: ${page ? policyForPage(read(page[1])) : value}`)
      }
      blocks.set(path, lines)
    }
  }
  // Cloudflare joins a header that two matching rules both set ("a, b"); Vercel took the last.
  const setBy = new Map()
  for (const [path, lines] of blocks) {
    for (const line of lines) {
      const name = line.trim().split(':')[0].toLowerCase()
      const value = line.slice(line.indexOf(':') + 1).trim()
      const other = setBy.get(name)
      if (other && (other.path === '/*' || path === '/*' || other.path.endsWith('/*') || path.endsWith('/*'))) {
        const [a, b] = [other.path, path].map((p) => p.replace(/\*$/, ''))
        const narrowLater = a.startsWith(b) ? null : b.startsWith(a)
        if (a.startsWith(b) || b.startsWith(a)) {
          const joinedMeansLast = name === 'content-security-policy' && narrowLater === true && policyCovers(value, other.value)
          if (!joinedMeansLast) throw untranslatable(`${name}, set for both ${other.path} and ${path}`)
        }
      }
      setBy.set(name, { path, value })
    }
  }
  return [BANNER, ...[...blocks].flatMap(([path, lines]) => [path, ...lines])].join('\n') + '\n'
}

export function cloudflareRedirects(config, files) {
  const has = new Set(files)
  const out = []
  if ((config.redirects ?? []).length) throw untranslatable('redirects (the site has none)')
  for (const rule of config.rewrites ?? []) {
    if (!new RegExp(`^${SEGMENTS}$`).test(rule.source)) throw untranslatable(`the rewrite source ${rule.source}`)
    if (has.has(rule.source) || has.has(`${rule.source}.html`) || has.has(`${rule.source}/index.html`)) continue
    // auto-trailing-slash sends /index.html to /, so a rewrite to it would loop: use the pretty path.
    const destination = rule.destination.replace(/\/index\.html$/, '/').replace(/\.html$/, '')
    out.push(`${rule.source} ${destination} 200`)
  }
  return [BANNER, ...out].join('\n') + '\n'
}

/**
 * The headers `_headers` text gives a request for `pathname`, as Cloudflare
 * applies them: every matching rule's, a header set twice joined with ", ",
 * `! Name` detaching one. The e2e site server answers with these, so the
 * browser suite sees the Worker's headers.
 */
export function headersFor(text, pathname) {
  const out = new Map()
  let matches = false
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    if (!/^\s/.test(line)) {
      const rule = line.trim()
      matches = rule.endsWith('*') ? pathname.startsWith(rule.slice(0, -1)) : pathname === rule
      continue
    }
    if (!matches) continue
    const entry = line.trim()
    if (entry.startsWith('! ')) {
      out.delete(entry.slice(2).trim().toLowerCase())
      continue
    }
    const at = entry.indexOf(':')
    const name = entry.slice(0, at).trim()
    const value = entry.slice(at + 1).trim()
    const key = name.toLowerCase()
    out.set(key, out.has(key) ? `${out.get(key)}, ${value}` : value)
  }
  return Object.fromEntries(out)
}

export function writeCloudflareAssets(dir, config) {
  const files = builtFiles(dir)
  writeFileSync(join(dir, '_headers'), cloudflareHeaders(config, files, (path) => readFileSync(join(dir, path), 'utf8')))
  writeFileSync(join(dir, '_redirects'), cloudflareRedirects(config, files))
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = resolve(import.meta.dirname, '..')
  const dir = resolve(process.argv[2] ?? join(root, 'dist/site'))
  if (!existsSync(join(dir, 'index.html'))) {
    console.error(`cloudflare-assets: no built site at ${dir} (run npm run build:vercel first)`)
    process.exit(1)
  }
  writeCloudflareAssets(dir, JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')))
  console.log(`cloudflare-assets: wrote _headers and _redirects in ${dir}`)
}
