// Orbit's API has no accounts: whoever reaches it is the owner. On a private
// network (a tailnet, a LAN) the owner's own browser can still be made to call
// it by any site they visit, so the server must refuse browser requests that
// come from another site, while the UI (same origin) and non-browser clients
// (the remote MCP client, curl) keep working.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, test } from "vitest";
import assert from "node:assert/strict";

const repoRoot = resolve(import.meta.dirname, "..", "..");
const orbitCli = join(repoRoot, "lib", "cli", "orbit.js");
const EVIL = "https://evil.example";

let child;
let base;
let logged = "";

beforeAll(async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "orbit-cross-site-"));
  const port = await freePort();
  child = spawn(process.execPath, [orbitCli, "run", "--port", String(port)], {
    cwd: repoRoot,
    env: { ...process.env, HOME: mkdtempSync(join(tmpdir(), "orbit-cross-site-home-")), DATA_DIR: dataDir, ORBIT_UPDATE_CHECK: "0", ORBIT_AUTO_BACKUPS: "0" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", (chunk) => { logged += chunk.toString("utf8"); });
  child.stderr.on("data", (chunk) => { logged += chunk.toString("utf8"); });
  await waitForOutput(child, /Starscape Orbit listening/);
  base = `http://127.0.0.1:${port}`;
});

afterAll(() => {
  child?.kill("SIGTERM");
});

async function boardNames() {
  const body = await (await fetch(`${base}/api/boards`)).json();
  return body.boards.map((board) => board.name);
}

test("non-browser clients and Orbit's own pages reach the API", async () => {
  assert.equal((await fetch(`${base}/api/boards`)).status, 200);
  const sameOrigin = await fetch(`${base}/api/boards`, { headers: { "Sec-Fetch-Site": "same-origin", Origin: base } });
  assert.equal(sameOrigin.status, 200);
  const typed = await fetch(`${base}/api/health`, { headers: { "Sec-Fetch-Site": "none" } });
  assert.equal(typed.status, 200);
  const created = await fetch(`${base}/api/boards`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", Origin: base },
    body: JSON.stringify({ name: "Own Page Board" })
  });
  assert.equal(created.status, 201);
  assert.ok((await boardNames()).includes("Own Page Board"));
});

test("API responses grant no cross-origin access", async () => {
  const res = await fetch(`${base}/api/boards`);
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  const preflight = await fetch(`${base}/api/boards`, {
    method: "OPTIONS",
    headers: { Origin: EVIL, "Access-Control-Request-Method": "DELETE" }
  });
  assert.equal(preflight.headers.get("access-control-allow-origin"), null);
});

test("cross-site and same-site browser requests are refused before any work", async () => {
  for (const site of ["cross-site", "same-site"]) {
    for (const path of ["/api/boards", "/api/bootstrap", "/api/events/stream"]) {
      const res = await fetch(`${base}${path}`, { headers: { "Sec-Fetch-Site": site, Origin: EVIL } });
      assert.equal(res.status, 403, `${site} ${path}`);
      assert.equal((await res.json()).error, "cross_site_request");
    }
  }
});

test("a form-style cross-site POST cannot plant a board", async () => {
  const res = await fetch(`${base}/api/boards`, {
    method: "POST",
    headers: { "Content-Type": "text/plain", "Sec-Fetch-Site": "cross-site", Origin: EVIL },
    body: JSON.stringify({ name: "Planted" })
  });
  assert.equal(res.status, 403);
  assert.ok(!(await boardNames()).includes("Planted"));
});

// Firefox sends a path's percent-encoding as written, and the router decodes it: /%61pi/... is the API.
test("a percent-encoded path is refused as the API route it reaches", async () => {
  for (const path of ["/%61pi/boards", "/%61%70%69/bootstrap", "/%61pi/events/stream", "/a%70i/boards"]) {
    const res = await fetch(`${base}${path}`, { headers: { "Sec-Fetch-Site": "cross-site", Origin: EVIL } });
    assert.equal(res.status, 403, path);
    assert.equal((await res.json()).error, "cross_site_request");
  }
  for (const path of ["/%61pi/boards", "/%61pi/cmd"]) {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "text/plain", "Sec-Fetch-Site": "cross-site", Origin: EVIL },
      body: JSON.stringify(path.endsWith("cmd") ? { command: 'boards new "Planted by command"' } : { name: "Planted encoded" })
    });
    assert.equal(res.status, 403, path);
  }
  const names = await boardNames();
  assert.ok(!names.includes("Planted encoded") && !names.includes("Planted by command"));
  // A non-browser client still reaches the route the router decodes.
  assert.equal((await fetch(`${base}/%61pi/boards`)).status, 200);
});

// The refusal is logged, and a page chooses the path: its encoded control characters must not reach
// the terminal decoded (an escape sequence there can write the clipboard or forge a log line).
test("a refused path is logged as it was sent, never decoded into control characters", async () => {
  const before = logged.length;
  for (const path of ["/api/x%1B]52;c;aGk=%07", "/%61pi/x%0AOrbit:%20200%20forged"]) {
    const res = await fetch(`${base}${path}`, { headers: { "Sec-Fetch-Site": "cross-site", Origin: EVIL } });
    assert.equal(res.status, 403, path);
  }
  await new Promise((done) => setTimeout(done, 200));
  const lines = logged.slice(before);
  assert.match(lines, /403 cross_site_request/);
  assert.equal(controlCharacters(lines), 0, JSON.stringify(lines));
  assert.doesNotMatch(lines, /^Orbit: 200 forged/m);
});

test("browsers without Fetch Metadata fall back to comparing Origin with the host", async () => {
  const foreign = await fetch(`${base}/api/boards`, { headers: { Origin: EVIL } });
  assert.equal(foreign.status, 403);
  const opaque = await fetch(`${base}/api/boards`, { headers: { Origin: "null" } });
  assert.equal(opaque.status, 403);
  const own = await fetch(`${base}/api/boards`, { headers: { Origin: base } });
  assert.equal(own.status, 200);
  // Behind a TLS proxy (tailscale serve) the page's origin is the proxy's name.
  const proxied = await fetch(`${base}/api/boards`, {
    headers: { Origin: "https://orbit.example.ts.net:13701", "X-Forwarded-Host": "orbit.example.ts.net:13701" }
  });
  assert.equal(proxied.status, 200);
});

test("the UI refuses to be framed by another site", async () => {
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
});

// The web app names its tab on every request (`x-orbit-tab`). That header is a hint for the screen,
// never a credential: a page on another site that sends it is refused like any other, and no
// preflight ever grants it, so a browser never lets such a page send it at all.
test("a cross-site write carrying x-orbit-tab is refused, and no preflight grants the header", async () => {
  const TAB = "tab_abcdef123456";
  const own = await fetch(`${base}/api/boards`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", Origin: base, "x-orbit-tab": TAB },
    body: JSON.stringify({ name: "Tabbed Own Board" })
  });
  assert.equal(own.status, 201, "the app's own page, with its tab, still writes");
  assert.ok((await boardNames()).includes("Tabbed Own Board"));

  const attempts = [
    { Origin: EVIL },
    { "Sec-Fetch-Site": "cross-site", Origin: EVIL },
    { "Sec-Fetch-Site": "cross-site" }
  ];
  for (const [index, headers] of attempts.entries()) {
    const res = await fetch(`${base}/api/boards`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-orbit-tab": TAB, ...headers },
      body: JSON.stringify({ name: `Tab planted ${index}` })
    });
    assert.equal(res.status, 403, JSON.stringify(headers));
    assert.equal((await res.json()).error, "cross_site_request");
  }
  const names = await boardNames();
  assert.deepEqual(names.filter((name) => name.startsWith("Tab planted")), []);

  for (const path of ["/api/boards", "/api/cmd"]) {
    const preflight = await fetch(`${base}${path}`, {
      method: "OPTIONS",
      headers: { Origin: EVIL, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-orbit-tab" }
    });
    assert.equal(preflight.headers.get("access-control-allow-origin"), null, path);
    assert.equal(preflight.headers.get("access-control-allow-headers"), null, path);
    assert.ok(preflight.status >= 400, `${path}: ${preflight.status}`);
  }
});

/** How many control characters the text holds, tab and line feed aside (a log keeps those). */
function controlCharacters(text) {
  return [...text].filter((ch) => {
    const code = ch.charCodeAt(0);
    return (code < 32 && code !== 9 && code !== 10) || code === 127;
  }).length;
}

function freePort() {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer();
    server.on("error", rejectPromise);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : null;
      server.close(() => (port ? resolvePromise(port) : rejectPromise(new Error("no port assigned"))));
    });
  });
}

function waitForOutput(proc, pattern, timeoutMs = 5000) {
  return new Promise((resolvePromise, rejectPromise) => {
    let buffer = "";
    const timer = setTimeout(() => rejectPromise(new Error(`timed out waiting for ${pattern}; got ${buffer}`)), timeoutMs);
    const onData = (chunk) => {
      buffer += chunk.toString("utf8");
      if (pattern.test(buffer)) {
        clearTimeout(timer);
        resolvePromise(buffer);
      }
    };
    proc.stdout.on("data", onData);
    proc.stderr.on("data", onData);
    proc.on("exit", (code, signal) => {
      clearTimeout(timer);
      rejectPromise(new Error(`server exited before ready: code=${code} signal=${signal}\n${buffer}`));
    });
  });
}
