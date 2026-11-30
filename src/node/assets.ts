/**
 * The app's files from a folder (dist/full). A path that names no file
 * answers with the app's page, as the app's hash routes expect; a path
 * outside the folder is refused. With no build in the folder, the page says
 * how to make one.
 */

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

/** /app and /app/... are the same files as /. */
function assetPath(pathname: string): string {
  return pathname === "/app" || pathname.startsWith("/app/") ? pathname.slice(4) || "/" : pathname;
}

/**
 * The page's Content-Security-Policy, which the build wrote beside it
 * (`csp.txt`: its inline scripts allowed by hash, nothing else inline). A
 * folder without one (a build from before it) still refuses framing.
 */
function pagePolicy(root: string): string {
  try {
    return readFileSync(resolve(root, "csp.txt"), "utf8").trim() || "frame-ancestors 'none'";
  } catch {
    return "frame-ancestors 'none'";
  }
}

export function folderAssets(root: string): (request: Request, pathname: string) => Promise<Response | null> {
  const policy = pagePolicy(root);
  const base = resolve(root);
  async function serve(request: Request, pathname: string): Promise<Response> {
    const path = assetPath(pathname);
    let decoded: string;
    try {
      decoded = decodeURIComponent(path === "/" ? "/index.html" : path);
    } catch {
      return new Response(null, { status: 404 });
    }
    const file = resolve(base, `.${decoded}`);
    // Inside the folder itself, not a sibling whose name starts with its own (full and full-old).
    if (file !== base && !file.startsWith(base + sep)) return new Response(null, { status: 403 });
    try {
      const data = await readFile(file);
      return new Response(request.method === "HEAD" ? null : (data as Uint8Array<ArrayBuffer>), {
        status: 200,
        headers: {
          "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
          "Cache-Control": "no-store",
          // Scripts only from Orbit itself, and another site must not frame the UI and steer clicks (clickjacking).
          "Content-Security-Policy": policy,
          "X-Frame-Options": "DENY"
        }
      });
    } catch {
      if (pathname !== "/") return serve(request, "/");
      return new Response("Orbit's web app isn't built here. In a checkout, run: node build.mjs\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  }
  return serve;
}
