// `orbit run` answers only to names it knows (against DNS rebinding):
// after a rebind, a hostile page's requests carry its own name in Host and a
// matching Origin, which the cross-site guard can't tell from Orbit's own
// page. So a request naming any other host gets 421 and one line on
// ORBIT_ALLOWED_HOSTS, and the callers Orbit has keep working: ss-intake on
// 127.0.0.1, agents on the tailnet name, a container's healthcheck on its own
// address, a reverse proxy's domain once named. And every response carries
// its security headers: nosniff, Referrer-Policy, and the page's script policy.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { policyForPage } from "../../scripts/page-policy.mjs";

const repoRoot = resolve(import.meta.dirname, "..", "..");
const orbitCli = join(repoRoot, "lib", "cli", "orbit.js");
const built = existsSync(join(repoRoot, "dist", "full", "index.html"));

let child;
let port;

beforeAll(async () => {
  const dataDir = mkdtempSync(join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-host-check-"));
  port = await freePort();
  child = spawn(process.execPath, [orbitCli, "run", "--port", String(port)], {
    cwd: repoRoot,
    env: { ...process.env, DATA_DIR: dataDir, HOME: dataDir, ORBIT_UPDATE_CHECK: "0", ORBIT_AUTO_BACKUPS: "0", ORBIT_ALLOWED_HOSTS: "orbit.example.com, Boards.Example.org:8443" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  await waitForOutput(child, /Starscape Orbit listening/);
});

afterAll(async () => {
  if (!child) return;
  const gone = new Promise((done) => child.once("exit", done));
  child.kill("SIGTERM");
  await gone;
});

/** One request with any Host (fetch won't set one), and its answer. */
function send(method, path, headers = {}, body) {
  return new Promise((done, fail) => {
    const req = httpRequest({ host: "127.0.0.1", port, method, path, headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (text += chunk));
      res.on("end", () => done({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on("error", fail);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

const boardNames = async () => JSON.parse((await send("GET", "/api/boards", { host: `127.0.0.1:${port}` })).text).boards.map((board) => board.name);

describe("the names Orbit answers to", () => {
  it("refuses a rebound name with 421 and one line on ORBIT_ALLOWED_HOSTS, however the page dresses the request", async () => {
    const evil = `rebind.evil.example:${port}`;
    const browserish = { host: evil, origin: `http://${evil}`, "sec-fetch-site": "same-origin" };
    const read = await send("GET", "/api/boards", browserish);
    expect(read.status).toBe(421);
    expect(read.text.trim().split("\n")).toHaveLength(1);
    expect(read.text).toContain("ORBIT_ALLOWED_HOSTS");
    expect(read.headers["content-type"]).toMatch(/^text\/plain/);
    const write = await send("POST", "/api/boards", browserish, { name: "Rebound Board" });
    expect(write.status).toBe(421);
    expect((await send("GET", "/", { host: evil })).status).toBe(421);
    expect((await send("GET", "/api/health", { host: `127.0.0.1:${port}`, "x-forwarded-host": "rebind.evil.example" })).status).toBe(421);
    expect((await send("GET", "/api/health", { host: "orbit.example.com.evil.example" })).status).toBe(421);
    expect(await boardNames()).not.toContain("Rebound Board");
  });

  it("answers ss-intake, the tailnet's agents, a container's healthcheck, localhost names and the allowed names", async () => {
    const answered = [
      `127.0.0.1:${port}`,
      "127.0.0.1:13701",
      `localhost:${port}`,
      "orbit.localhost",
      `[::1]:${port}`,
      "172.17.0.2:13701",
      "vps-starscape.lionfish-acrux.ts.net:13701",
      "vps-starscape.lionfish-acrux.ts.net.",
      "orbit.example.com",
      "ORBIT.example.com:443",
      "boards.example.org:8443"
    ];
    for (const host of answered) expect((await send("GET", "/api/health", { host })).status, host).toBe(200);
    const proxied = await send("POST", "/api/boards", { host: `127.0.0.1:${port}`, "x-forwarded-host": "vps-starscape.lionfish-acrux.ts.net:13701", origin: "https://vps-starscape.lionfish-acrux.ts.net:13701", "sec-fetch-site": "same-origin" }, { name: "Tailnet Board" });
    expect(proxied.status, proxied.text).toBe(201);
    expect(await boardNames()).toContain("Tailnet Board");
  });
});

describe("the headers every response carries", () => {
  it("nosniff and Referrer-Policy on the API, a refusal, a 404 and the page", async () => {
    const host = { host: `127.0.0.1:${port}` };
    for (const answer of [await send("GET", "/api/boards", host), await send("GET", "/api/nope", host), await send("GET", "/api/health", { host: "rebind.evil.example" }), await send("GET", "/", host)]) {
      expect(answer.headers["x-content-type-options"]).toBe("nosniff");
    }
    expect((await send("GET", "/api/boards", host)).headers["referrer-policy"]).toBe("same-origin");
  });

  it.skipIf(!built)("the page's script policy, its inline scripts allowed by hash, as the build computed it", async () => {
    const page = await send("GET", "/", { host: `127.0.0.1:${port}` });
    expect(page.status).toBe(200);
    const policy = page.headers["content-security-policy"];
    expect(policy).toBe(policyForPage(page.text));
    expect(policy).toBe(readFileSync(join(repoRoot, "dist", "full", "csp.txt"), "utf8").trim());
    expect(policy).toMatch(/script-src 'self' 'sha256-[^']+' 'sha256-[^']+';/);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(page.headers["x-frame-options"]).toBe("DENY");
  });
});

function freePort() {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port: found } = server.address();
      server.close(() => done(found));
    });
  });
}

function waitForOutput(proc, pattern) {
  return new Promise((done, fail) => {
    let seen = "";
    const timer = setTimeout(() => fail(new Error(`Timed out waiting for ${pattern}: ${seen}`)), 20_000);
    for (const stream of [proc.stdout, proc.stderr]) {
      stream.on("data", (chunk) => {
        seen += chunk;
        if (pattern.test(seen)) {
          clearTimeout(timer);
          done();
        }
      });
    }
    proc.once("exit", (code) => fail(new Error(`Orbit exited ${code}: ${seen}`)));
  });
}
