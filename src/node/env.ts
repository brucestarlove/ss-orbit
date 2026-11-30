/**
 * What Orbit reads from the environment, checked once where it enters. A
 * value that can't be used falls back to its default,
 * except ORBIT_MODE, which is refused: a typo there would quietly point an
 * agent at the wrong Orbit. Plain checks, not zod: every command reads the
 * environment, and loading zod costs one-shot commands like `orbit view`
 * more than their whole start (60 to 100 ms).
 */

import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { allowedHostsFrom } from "./host-check.ts";

/** A value with its spaces trimmed, or undefined when it is missing or blank. */
const text = (value: string | undefined): string | undefined => value?.trim() || undefined;

/** A whole number of at least `min`, or the fallback. */
function whole(value: string | undefined, fallback: number, min = 0): number {
  const trimmed = value?.trim() ?? "";
  if (!/^\d+$/.test(trimmed)) return fallback;
  const number = Number(trimmed);
  return Number.isSafeInteger(number) && number >= min ? number : fallback;
}

/** True when the value says off: 0, false or off. */
const isOff = (value: string | undefined): boolean => ["0", "false", "off"].includes((value ?? "1").trim().toLowerCase());

export interface OrbitEnv {
  dataDir: string;
  /** True when Orbit uses its default, ~/.starscape/orbit, which an agent's `orbit mcp` finds without being told. */
  dataDirIsDefault: boolean;
  /** An older Orbit's default data folder, ~/.orbit: what `orbit migrate` reads when no folder is named. */
  olderDataDir: string;
  /** Null when no PORT was given (Orbit starts at 13701 and moves up past busy ports). */
  port: number | null;
  host: string;
  /** Names besides IP addresses, localhost and tailnet names that `orbit run` answers to (ORBIT_ALLOWED_HOSTS). */
  allowedHosts: string[];
  mode: "local" | "remote";
  apiUrl: string;
  /** An agent token for a remote Orbit with accounts, sent as Authorization: Bearer. */
  apiToken: string;
  /** The path `orbit run` serves Orbit under (`/orbit` behind a reverse proxy's path); empty for the root. */
  basePath: string;
  agentName: string;
  board: string | null;
  backups: { enabled: boolean; delayMs: number; retention: number };
  selfUpdate: boolean;
  updates: { enabled: boolean; ttlMinutes: number; branch: string; token: string; docker: boolean };
}

/** The headers a remote client sends: the agent's name, and its token when it has one. */
export function remoteHeaders(env: Pick<OrbitEnv, "agentName" | "apiToken">): Record<string, string> {
  return { "x-orbit-actor-type": "agent", "x-orbit-agent-name": env.agentName, ...(env.apiToken ? { Authorization: `Bearer ${env.apiToken}` } : {}) };
}

/**
 * Why a remote client must not send its token to this address, or null when it may. Plain http:
 * carries the token in clear, so it goes only where the wire stays on this computer (127.0.0.1,
 * ::1, localhost) or inside a tailnet, which encrypts it (a *.ts.net name, or 100.64.0.0/10).
 */
export function remoteUrlProblem(env: Pick<OrbitEnv, "apiUrl" | "apiToken">): string | null {
  if (!env.apiToken) return null;
  let url: URL;
  try {
    url = new URL(env.apiUrl);
  } catch {
    return null; // Not an address at all: the request fails on its own, before anything is sent.
  }
  if (url.protocol === "https:" || (url.protocol === "http:" && staysPrivate(url.hostname))) return null;
  return "Orbit sends ORBIT_API_TOKEN only to an https: ORBIT_API_URL, or over plain http: to this computer or a tailnet address, because anywhere else it would travel unencrypted: use the server's https: address.";
}

function staysPrivate(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return true;
  if (/^([a-z0-9-]+\.)+ts\.net$/.test(host)) return true;
  // Tailscale's addresses: 100.64.0.0/10. The URL parser has already written any IPv4 form as four numbers.
  const v4 = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  return Boolean(v4 && Number(v4[1]) >= 64 && Number(v4[1]) <= 127);
}

/**
 * The fetch a remote client uses: it never follows a redirect, since that would send the command
 * (and every header but the token) somewhere ORBIT_API_URL doesn't name. A redirect is refused
 * with the address it pointed to.
 */
export function remoteFetch(apiUrl: string): typeof fetch {
  return async (input, init) => {
    const response = await fetch(input, { ...init, redirect: "manual" });
    if (response.status < 300 || response.status > 399) return response;
    await response.body?.cancel().catch(() => undefined);
    const asked = new URL(input instanceof Request ? input.url : String(input));
    const location = response.headers.get("location");
    if (!location) throw new Error(`Orbit at ORBIT_API_URL answered ${response.status}, a redirect with no address; check ORBIT_API_URL.`);
    const target = new URL(location, asked);
    // Point at the Orbit, not the route: what follows ORBIT_API_URL in the request is taken off the target too.
    const route = asked.pathname.slice(new URL(apiUrl).pathname.replace(/\/+$/, "").length);
    if (route && target.pathname.endsWith(route)) target.pathname = target.pathname.slice(0, -route.length) || "/";
    target.username = "";
    target.password = "";
    target.search = "";
    target.hash = "";
    throw new Error(`Orbit at ORBIT_API_URL answered with a redirect to ${target.href.replace(/\/$/, "")}, which Orbit doesn't follow: set ORBIT_API_URL to that address.`);
  };
}

export function readEnv(env: NodeJS.ProcessEnv = process.env): OrbitEnv {
  const home = resolve(text(env.HOME) ?? homedir());
  // Each Starscape product keeps its own folder under ~/.starscape, which the Suite can link.
  const fallbackDir = join(home, ".starscape", "orbit");
  const dataDir = resolve(text(env.DATA_DIR) ?? fallbackDir);
  const modeWord = (env.ORBIT_MODE ?? "local").trim().toLowerCase();
  if (!["local", "", "remote", "http"].includes(modeWord)) throw new Error(`Unsupported ORBIT_MODE: ${env.ORBIT_MODE ?? ""}`);
  const portText = text(env.PORT);
  const port = portText && /^\d{1,5}$/.test(portText) ? Number(portText) : null;
  return {
    dataDir,
    dataDirIsDefault: dataDir === resolve(fallbackDir),
    olderDataDir: join(home, ".orbit"),
    port,
    host: text(env.HOST) ?? text(env.ORBIT_HOST) ?? "127.0.0.1",
    allowedHosts: allowedHostsFrom(env.ORBIT_ALLOWED_HOSTS),
    mode: modeWord === "remote" || modeWord === "http" ? "remote" : "local",
    apiUrl: (text(env.ORBIT_API_URL) ?? "").replace(/\/+$/, ""),
    apiToken: text(env.ORBIT_API_TOKEN) ?? "",
    basePath: text(env.ORBIT_BASE_PATH) ?? "",
    agentName: text(env.ORBIT_AGENT_NAME) ?? "agent",
    board: text(env.ORBIT_BOARD) ?? text(env.ORBIT_DEFAULT_BOARD) ?? null,
    backups: { enabled: !isOff(env.ORBIT_AUTO_BACKUPS), delayMs: whole(env.ORBIT_AUTO_BACKUP_DELAY_MS, 120_000), retention: whole(env.ORBIT_BACKUP_RETENTION, 30, 1) },
    selfUpdate: text(env.ORBIT_SELF_UPDATE) === "1",
    updates: { enabled: text(env.ORBIT_UPDATE_CHECK) !== "0", ttlMinutes: whole(env.ORBIT_UPDATE_TTL, 60, 1), branch: text(env.ORBIT_UPDATE_BRANCH) ?? "master", token: text(env.ORBIT_GITHUB_TOKEN) ?? "", docker: text(env.ORBIT_DOCKER) === "1" }
  };
}
