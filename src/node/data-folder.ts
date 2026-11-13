/**
 * The default data folder on this computer: made for its user alone, and
 * whether an older Orbit's boards wait in its old default for `orbit migrate`.
 */

import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { OrbitEnv } from "./env.ts";

/**
 * Makes ~/.starscape and ~/.starscape/orbit when they are missing, readable by
 * this user alone (0700), because boards are private work. A folder that
 * exists keeps its mode, and a DATA_DIR someone set is the store's to make.
 */
export function makeDefaultDataDir(env: OrbitEnv): void {
  if (env.dataDirIsDefault) mkdirSync(env.dataDir, { recursive: true, mode: 0o700 });
}

/**
 * True when Orbit runs on its default folder and an older Orbit's registry is
 * in ~/.orbit. Only the file's presence is checked: it is never opened.
 */
export function olderDataWaiting(env: OrbitEnv): boolean {
  return env.dataDirIsDefault && existsSync(join(env.olderDataDir, "registry.db"));
}

/**
 * The numbered steps `orbit run` prints under "Next:". While the default
 * folder holds no boards and the old one does, bringing them comes first.
 */
export function nextSteps(url: string, open: string, older: boolean): string[] {
  const steps = [
    ...(older ? ["Bring your boards from an older Orbit (in ~/.orbit): run orbit migrate in a terminal (it only reads the old files)."] : []),
    `Open ${url} in your browser${open ? ` ${open}` : ""}.`,
    "Connect your agents: in the app, Help, then Connect your agents. Or run orbit help."
  ];
  return steps.map((step, i) => `  ${String(i + 1)}. ${step}`);
}
