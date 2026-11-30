/**
 * `orbit run`: the app and the API on this computer, over @hono/node-server.
 * It listens on 127.0.0.1 unless HOST says otherwise (the API has no
 * accounts, so it is never exposed by accident), starts at 13701 and moves
 * up past busy ports unless PORT names one, then says what to do next.
 */

import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createAdaptorServer } from "@hono/node-server";
import { cleanBasePath, createOrbitApp } from "../http/app.ts";
import { folderAssets } from "./assets.ts";
import { nextSteps } from "./data-folder.ts";
import { hostCheck, misdirected } from "./host-check.ts";
import type { HostCheck } from "./host-check.ts";
import type { OrbitEnv } from "./env.ts";
import { hostServices } from "./host-services.ts";
import { PACKAGE_ROOT, openLocalOrbit, packageVersion, publicDir } from "./local.ts";

const DEFAULT_PORT = 13701;

function displayHost(host: string): string {
  return !host || host === "::" || host === "0.0.0.0" ? "localhost" : host;
}

function networkUrls(port: number): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((item) => item && item.family === "IPv4" && !item.internal)
    .map((item) => `http://${item?.address ?? ""}:${port}`);
}

/**
 * What `orbit run` adds around the app: a request naming a host Orbit doesn't
 * answer to is refused (DNS rebinding; host-check.ts), and every response
 * says not to sniff its type and to send the page's address only to Orbit
 * itself.
 */
function guarded(fetch: (request: Request) => Promise<Response>, check: HostCheck, basePath: string): (request: Request) => Promise<Response> {
  const alias = `${basePath}/app`;
  return async (request) => {
    const refused = check.refused(request.headers);
    if (refused !== null) {
      console.error(`Orbit: 421 for the host name ${refused.replace(/[^A-Za-z0-9.:[\]_-]/g, "").slice(0, 120)} on ${request.method} ${new URL(request.url).pathname} (see ORBIT_ALLOWED_HOSTS)`);
      return misdirected(refused);
    }
    // /app is the same Orbit as / (older links): its page, files and API, so the page's relative API address works there too.
    const url = new URL(request.url);
    if (url.pathname === alias || url.pathname.startsWith(`${alias}/`)) {
      url.pathname = `${basePath}${url.pathname.slice(alias.length) || "/"}`;
      const hasBody = request.method !== "GET" && request.method !== "HEAD" && request.body !== null;
      request = new Request(url, { method: request.method, headers: request.headers, signal: request.signal, ...(hasBody ? { body: request.body, duplex: "half" } : {}) });
    }
    const response = await fetch(request);
    const headers = new Headers(response.headers);
    headers.set("X-Content-Type-Options", "nosniff");
    if (!headers.has("Referrer-Policy")) headers.set("Referrer-Policy", "same-origin");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };
}

export async function runServer(env: OrbitEnv): Promise<void> {
  const local = await openLocalOrbit(env, { host: hostServices(env, env.dataDir) });
  const { orbit } = local;
  const basePath = cleanBasePath(env.basePath);
  const app = createOrbitApp(orbit, {
    assets: folderAssets(publicDir()),
    version: packageVersion(),
    basePath,
    mcp: { guide: () => readFileSync(join(PACKAGE_ROOT, "docs", "AGENT_GUIDE.md"), "utf8") },
    log: (line) => { console.error(line); }
  });
  const server = createAdaptorServer({ fetch: guarded(app.fetch, hostCheck({ bind: env.host, allowed: env.allowedHosts }), basePath) });
  const first = env.port ?? DEFAULT_PORT;
  let port = first;

  const listen = (): void => {
    server.listen(port, env.host);
  };

  server.on("error", (error: NodeJS.ErrnoException) => {
    if (env.port === null && error.code === "EADDRINUSE" && port < first + 99) {
      port += 1;
      console.warn(`[orbit] Port ${port - 1} is in use; trying ${port}.`);
      listen();
      return;
    }
    console.error(error);
    void local.close().finally(() => process.exit(1));
  });

  server.on("listening", () => {
    void (async () => {
      const address = server.address() as AddressInfo | null;
      const boundPort = address?.port ?? port;
      const url = `http://${displayHost(address?.address ?? env.host)}:${boundPort}${basePath}`;
      const boards = (await orbit.context({ id: "local", name: "local", type: "human", role: "owner", permissions: [], boards: ["*"] }).store.boards.list()).length;
      console.log(`Starscape Orbit listening on ${url}`);
      // An upgrader's first sight of v2: an empty folder, and their old boards one command away, first.
      const older = !boards && orbit.deployment.older_data;
      const others = ["0.0.0.0", "::"].includes(env.host) ? networkUrls(boundPort).filter((other) => other !== url) : [];
      if (others.length) console.log(`Network: ${others.join(", ")}`);
      // What a newcomer does next: open the app, then tell their agents.
      console.log("");
      console.log("Next:");
      nextSteps(url, boards ? "to see your boards" : older ? "to see them" : "and make a board", older).forEach((line) => { console.log(line); });
      console.log("");
      console.log(`Boards: ${boards || "none yet"}, in ${env.dataDir}`);
      console.log("Stop it with Ctrl+C.");
    })();
  });

  let stopping = false;
  const shutdown = (): void => {
    if (stopping) return;
    stopping = true;
    void app.close?.();
    server.close(() => {
      void local.close().finally(() => process.exit(0));
    });
    setTimeout(() => {
      void local.close().finally(() => process.exit(0));
    }, 1500).unref();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  listen();
}
