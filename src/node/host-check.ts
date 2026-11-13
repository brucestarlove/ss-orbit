/**
 * The names `orbit run` answers to. The API has no accounts and trusts its
 * own pages, so a page of another site that a DNS rebind points at this
 * computer would look like Orbit's own (same Host, same Origin). A browser
 * always says which name it asked for, so a request naming anything else is
 * refused (421) before it reaches the app: an IP address, `localhost` and
 * `*.localhost`, a tailnet name (`*.ts.net`), the name HOST binds to, and
 * the names in ORBIT_ALLOWED_HOSTS (a reverse proxy's own domain, a short
 * tailnet name, a `.local` or LAN name) are answered. The same goes for X-Forwarded-Host, which a proxy sets.
 */

import { isIP } from "node:net";

/** A Host header's name, without its port, lowercased and without a final dot; "" for none. */
export function hostName(value: string): string {
  const host = value.trim().toLowerCase();
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    return end > 0 ? host.slice(1, end) : host;
  }
  const colon = host.lastIndexOf(":");
  // One colon is a port; more is a bare IPv6 address (not valid in Host, but an address all the same).
  const name = colon > -1 && host.indexOf(":") === colon ? host.slice(0, colon) : host;
  return name.replace(/\.$/, "");
}

export interface HostCheck {
  /** The name a request was refused for, or null when every name it gives is one Orbit answers to. */
  refused(headers: Headers): string | null;
}

/** Names from ORBIT_ALLOWED_HOSTS: comma-separated, each a name (a port, if given, is ignored). */
export function allowedHostsFrom(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map(hostName)
    .filter(Boolean);
}

export function hostCheck(options: { bind: string; allowed: readonly string[] }): HostCheck {
  const named = new Set([...options.allowed.map(hostName), hostName(options.bind)].filter(Boolean));
  const answers = (name: string): boolean =>
    isIP(name) !== 0 || name === "localhost" || name.endsWith(".localhost") || name.endsWith(".ts.net") || named.has(name);
  return {
    refused(headers) {
      const given = [headers.get("host"), ...(headers.get("x-forwarded-host") ?? "").split(",")].map((value) => (value ?? "").trim()).filter(Boolean);
      for (const value of given) {
        const name = hostName(value);
        if (!answers(name)) return name || value;
      }
      return null;
    }
  };
}

/** The one plain line a refused name gets. */
export function misdirected(name: string): Response {
  const shown = name.replace(/[^A-Za-z0-9.:[\]_-]/g, "").slice(0, 120) || "given";
  return new Response(`Orbit doesn't answer to the name ${shown}. To use it, add ${shown} to ORBIT_ALLOWED_HOSTS (comma-separated) where Orbit runs, then restart it.\n`, {
    status: 421,
    headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" }
  });
}
