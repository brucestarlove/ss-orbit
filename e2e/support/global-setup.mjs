// Builds the two targets once per run: dist/full for `orbit run`, and
// dist/preview then dist/site for the site edition. E2E_BUILD=0 skips it.

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { REPO_ROOT } from "../../test/support/orbit-under-test.mjs";

export default function globalSetup() {
  if (process.env.E2E_BUILD === "0") return;
  for (const edition of ["full", "preview", "site"]) {
    const built = spawnSync(process.execPath, [join(REPO_ROOT, "build.mjs"), `--edition=${edition}`], { cwd: REPO_ROOT, encoding: "utf8" });
    if (built.status !== 0) throw new Error(`node build.mjs --edition=${edition} failed:\n${built.stdout}${built.stderr}`);
  }
}
