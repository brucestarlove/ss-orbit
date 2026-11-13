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
  agentName: string;
  board: string | null;
  backups: { enabled: boolean; delayMs: number; retention: number };
  selfUpdate: boolean;
  updates: { enabled: boolean; ttlMinutes: number; branch: string; token: string; docker: boolean };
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
    agentName: text(env.ORBIT_AGENT_NAME) ?? "agent",
    board: text(env.ORBIT_BOARD) ?? text(env.ORBIT_DEFAULT_BOARD) ?? null,
    backups: { enabled: !isOff(env.ORBIT_AUTO_BACKUPS), delayMs: whole(env.ORBIT_AUTO_BACKUP_DELAY_MS, 120_000), retention: whole(env.ORBIT_BACKUP_RETENTION, 30, 1) },
    selfUpdate: text(env.ORBIT_SELF_UPDATE) === "1",
    updates: { enabled: text(env.ORBIT_UPDATE_CHECK) !== "0", ttlMinutes: whole(env.ORBIT_UPDATE_TTL, 60, 1), branch: text(env.ORBIT_UPDATE_BRANCH) ?? "master", token: text(env.ORBIT_GITHUB_TOKEN) ?? "", docker: text(env.ORBIT_DOCKER) === "1" }
  };
}
