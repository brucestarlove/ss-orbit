// The site's headers, the landing's and the browser edition's: the
// Worker serves vercel.json's rules through scripts/cloudflare-assets.mjs,
// and every path, the landing and the app at /app/ alike, may not be framed
// or sniffed; /app/ carries the app page's script policy, its inline scripts
// allowed by the hash of the page as built. A header two rules set is
// refused unless joining them means the narrower one, as Vercel's last rule
// did.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { cloudflareHeaders, headersFor } from "../../scripts/cloudflare-assets.mjs";
import { policyForPage } from "../../scripts/page-policy.mjs";

const repoRoot = resolve(import.meta.dirname, "..", "..");
const config = JSON.parse(readFileSync(join(repoRoot, "vercel.json"), "utf8"));
const APP_PAGE = `<!doctype html><script>document.documentElement.dataset.fonts = "1";</script><script type="module" src="/app/js/app.js"></script><script>window.splash = 1;</script>`;
const files = ["/index.html", "/guide.md", "/app/index.html", "/app/js/app.js", "/app/styles.abc.css", "/app/orbits-logo.png", "/app/favicon-32x32.png", "/app/apple-touch-icon.png", "/app/orbits-favicon.png", "/app/orbits-logo-bg.png", "/app/orbits-logo-bg-wide.png"];
const rules = cloudflareHeaders(config, files, (path) => (path === "/app/index.html" ? APP_PAGE : ""));

/** The policies a joined Content-Security-Policy header holds; a browser enforces each. */
const policies = (value) => value.split(/,\s*(?=[a-z-]+\s)/).map((policy) => policy.trim());

describe("the site's headers", () => {
  it("refuse framing and sniffing on every path", () => {
    for (const path of ["/", "/install", "/guide.md", "/app/", "/app/js/app.js", "/app/styles.abc.css", "/app/orbits-logo.png"]) {
      const headers = headersFor(rules, path);
      expect(headers["x-frame-options"], path).toBe("DENY");
      expect(headers["x-content-type-options"], path).toBe("nosniff");
      expect(policies(headers["content-security-policy"] ?? "").some((policy) => policy.split(";").map((part) => part.trim()).includes("frame-ancestors 'none'")), path).toBe(true);
    }
  });

  it("give /app/ the app page's script policy, its inline scripts by hash, which the joined header means exactly", () => {
    const headers = headersFor(rules, "/app/");
    const page = policyForPage(APP_PAGE);
    expect(page).toMatch(/script-src 'self' 'sha256-[^']+' 'sha256-[^']+';/);
    expect(policies(headers["content-security-policy"] ?? "")).toEqual(["frame-ancestors 'none'", page]);
    expect(headersFor(rules, "/")["content-security-policy"]).toBe("frame-ancestors 'none'");
  });

  it("refuse a rule pair whose joined header would mean something Vercel's last rule didn't", () => {
    const widened = { headers: [...config.headers, { source: "/app/(.*)", headers: [{ key: "Content-Security-Policy", value: "default-src *" }] }] };
    expect(() => cloudflareHeaders(widened, files, () => APP_PAGE)).toThrow(/content-security-policy, set for both/);
    expect(() => cloudflareHeaders(config, files)).toThrow(/no built \/app\/index\.html/);
  });
});
