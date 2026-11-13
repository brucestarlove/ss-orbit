/**
 * What the computer Orbit runs on does for the app open on it: the update
 * check (the version on GitHub's default branch, cached; only the server
 * polls, so GitHub's limits never matter), the opt-in self-update, and a
 * folder picker. The HTTP app reaches them through `HostServices`.
 */

import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { VersionInfo } from "../client/types.ts";
import type { HostServices } from "../client/types.ts";
import type { OrbitEnv } from "./env.ts";
import { PACKAGE_ROOT, packageVersion } from "./local.ts";

const CHECK_TIMEOUT_MS = 5000;

function repoCoordinates(): { owner: string; repo: string } {
  let url = "";
  try {
    const pkg = JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8")) as { repository?: { url?: string } };
    url = pkg.repository?.url ?? "";
  } catch {
    url = "";
  }
  const match = /github\.com[/:]([^/]+)\/([^/.]+)/i.exec(url);
  return { owner: match?.[1] ?? "brucestarlove", repo: match?.[2] ?? "ss-orbit" };
}

/** How this Orbit runs, which decides the update instructions the app shows. */
function deployMode(env: OrbitEnv): "docker" | "source" | "dist" {
  if (env.updates.docker || existsSync("/.dockerenv")) return "docker";
  if (existsSync(join(PACKAGE_ROOT, ".git"))) return "source";
  return "dist";
}

/** True when `latest` is strictly newer than `current` ("a.b.c", any suffix ignored). */
function isNewer(latest: string, current: string): boolean {
  const parse = (v: string): number[] => v.replace(/^v/, "").split(/[.+-]/).map((n) => Number(n) || 0);
  const a = parse(latest);
  const b = parse(current);
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] ?? 0) > (b[i] ?? 0)) return true;
    if ((a[i] ?? 0) < (b[i] ?? 0)) return false;
  }
  return false;
}

async function fetchLatest(env: OrbitEnv): Promise<{ latest?: string; error?: string }> {
  const { owner, repo } = repoCoordinates();
  const headers: Record<string, string> = { Accept: "application/vnd.github.raw+json", "User-Agent": "orbit-update-check" };
  if (env.updates.token) headers.Authorization = `Bearer ${env.updates.token}`;
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/package.json?ref=${encodeURIComponent(env.updates.branch)}`, { headers, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    if (res.status === 403 || res.status === 429) return { error: "rate_limited" };
    if (!res.ok) return { error: `http_${res.status}` };
    const { version } = JSON.parse(await res.text()) as { version?: unknown };
    if (typeof version !== "string" || !version) return { error: "no_version" };
    return { latest: version };
  } catch (error) {
    return { error: error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError") ? "timeout" : "unreachable" };
  }
}

/** A folder picker on this computer, by platform: the commands to try in order. */
function pickerCommands(title: string): { command: string; args: string[] }[] {
  const windows = {
    command: "powershell.exe",
    args: [
      "-NoProfile",
      "-STA",
      "-Command",
      [
        "Add-Type -AssemblyName System.Windows.Forms",
        "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
        `$dialog.Description = ${JSON.stringify(title)}`,
        "if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {",
        "  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
        "  Write-Output $dialog.SelectedPath",
        "}"
      ].join("; ")
    ]
  };
  if (process.platform === "darwin") return [{ command: "osascript", args: ["-e", `POSIX path of (choose folder with prompt ${JSON.stringify(title)})`] }];
  if (process.platform === "win32") return [windows];
  return [{ command: "zenity", args: ["--file-selection", "--directory", "--title", title] }, { command: "kdialog", args: ["--getexistingdirectory", ".", title] }, windows];
}

function wslPath(raw: string): string {
  const drive = /^([a-zA-Z]):[\\/](.*)$/.exec(raw.trim());
  if (!drive) return raw.trim();
  return `/mnt/${(drive[1] ?? "").toLowerCase()}/${(drive[2] ?? "").replace(/\\/g, "/").replace(/^\/+/, "")}`;
}

async function pickFolder(): Promise<Record<string, unknown> & { unsupported?: boolean }> {
  const run = promisify(execFile);
  const commands = pickerCommands("Choose repo folder for Orbit board");
  let missing = 0;
  for (const spec of commands) {
    try {
      const { stdout } = await run(spec.command, spec.args, { encoding: "utf8", timeout: 120_000, windowsHide: false });
      const raw = stdout.trim();
      const path = raw ? resolve(process.platform === "linux" && spec.command === "powershell.exe" ? wslPath(raw) : raw) : "";
      return path ? { path } : { canceled: true };
    } catch (error) {
      const failure = error as { code?: unknown; stderr?: unknown };
      if (failure.code === "ENOENT") {
        missing += 1;
        continue;
      }
      if (failure.code === 1 && /cancel/i.test(typeof failure.stderr === "string" ? failure.stderr : "")) return { canceled: true };
      throw error;
    }
  }
  return missing === commands.length ? { unsupported: true } : { canceled: true };
}

export function hostServices(env: OrbitEnv, dataDir: string): HostServices {
  let cache: { at: number; payload: VersionInfo } | null = null;
  const fixed = (): Pick<VersionInfo, "current" | "deployMode" | "selfUpdate" | "repoUrl" | "changesUrl"> => {
    const { owner, repo } = repoCoordinates();
    return { current: packageVersion(), deployMode: deployMode(env), selfUpdate: env.selfUpdate, repoUrl: `https://github.com/${owner}/${repo}`, changesUrl: `https://github.com/${owner}/${repo}/commits/${env.updates.branch}` };
  };
  return {
    async version({ force }) {
      if (!env.updates.enabled) return { ...fixed(), enabled: false, latest: null, updateAvailable: false, error: null, checkedAt: null };
      if (!force && cache && Date.now() - cache.at < env.updates.ttlMinutes * 60_000) return cache.payload;
      const result = await fetchLatest(env);
      const payload: VersionInfo = { ...fixed(), enabled: true, latest: result.latest ?? null, updateAvailable: Boolean(result.latest) && isNewer(result.latest ?? "", packageVersion()), error: result.error ?? null, checkedAt: new Date().toISOString() };
      cache = { at: Date.now(), payload };
      return payload;
    },
    selfUpdate() {
      if (!env.selfUpdate) return null;
      const script = join(PACKAGE_ROOT, "scripts", "update.sh");
      if (!existsSync(script)) return { started: false, error: "script_missing" };
      const child = spawn("bash", [script], { cwd: PACKAGE_ROOT, detached: true, stdio: "ignore", env: { ...process.env, ORBIT_REPO_DIR: PACKAGE_ROOT, ORBIT_SERVER_PID: String(process.pid), ORBIT_DATA_DIR: dataDir } });
      child.unref();
      return { started: true };
    },
    pickFolder
  };
}
