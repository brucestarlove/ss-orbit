#!/usr/bin/env bash
# Packed install check: installs the npm pack tarball in PACK_DIR into a
# scratch prefix with the given node, then from an unrelated folder runs the
# commands, MCP, the app, and a typed consumer of the package's exports.
# Usage: PACK_DIR=<dir> scripts/pack-check.sh <node-bin-dir> <name> <port>
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TSC="$ROOT/node_modules/.bin/tsc"
BIN=$1; NAME=$2; PORT=$3
P=${PACK_DIR:?set PACK_DIR to the folder holding the npm pack tarball}
W=$P/$NAME; rm -rf "$W"; mkdir -p "$W/prefix" "$W/home" "$W/data" "$W/elsewhere"
export PATH="$BIN:$PATH"
echo "node $(node -v), npm $(npm -v)"
# The tarball npm pack names after this checkout's version.
TGZ="$P/starlove-orbit-$(node -p "require('$ROOT/package.json').version").tgz"
[ -f "$TGZ" ] || { echo "no tarball at $TGZ" >&2; exit 1; }
( cd "$W/elsewhere" && env TMPDIR="$W" npm install --prefix "$W/prefix" --no-audit --no-fund --loglevel=error "$TGZ" > "$W/install.log" 2>&1 ) || { tail -20 "$W/install.log"; exit 1; }
ORBIT="$W/prefix/node_modules/.bin/orbit"
run() { ( cd "$W/elsewhere" && exec env -u ORBIT_ACCESS_TOKEN -u PROJECT_ROOT HOME="$W/home" DATA_DIR="$W/data" TMPDIR="$W" ORBIT_UPDATE_CHECK=0 "$@" ); }
run "$ORBIT" -v
run "$ORBIT" boards new Garden
run "$ORBIT" new "Water the ferns" --priority high
run env ORBIT_AGENT_NAME=crea "$ORBIT" take 1 | head -3
run "$ORBIT" view
echo "--- mcp"
INIT='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}'
NOTE='{"jsonrpc":"2.0","method":"notifications/initialized"}'
LIST='{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
CALL='{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"orbit_read","arguments":{"command":"view"}}}'
printf '%s\n%s\n%s\n%s\n' "$INIT" "$NOTE" "$LIST" "$CALL" | run timeout 10 "$ORBIT" mcp > "$W/mcp.out" 2> "$W/mcp.err" || true
python3 - "$W/mcp.out" <<'EOF'
import json, sys
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
by = {m.get("id"): m for m in lines}
print("mcp server:", by[1]["result"]["serverInfo"], "tools:", [t["name"] for t in by[2]["result"]["tools"]])
print("orbit_read view:", by[3]["result"]["content"][0]["text"].splitlines()[0])
EOF
echo "mcp stderr: $(wc -c < "$W/mcp.err") bytes"
echo "--- 1.x's MCP registration"
# What 1.x's orbit init told people to add: node <package>/src/cli/orbit.js mcp --cwd <repo>.
OLD_BIN="$W/prefix/node_modules/@starlove/orbit/src/cli/orbit.js"
mkdir -p "$W/repo"
printf '%s\n%s\n%s\n%s\n' "$INIT" "$NOTE" "$LIST" "$CALL" | run timeout 10 node "$OLD_BIN" mcp --cwd "$W/repo" > "$W/mcp-1x.out" 2> "$W/mcp-1x.err" || true
python3 - "$W/mcp-1x.out" "$W/mcp-1x.err" <<'EOF'
import json, sys
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
by = {m.get("id"): m for m in lines}
err = open(sys.argv[2]).read().strip()
if 2 not in by:
    sys.exit(f"1.x's registration didn't start: {err[:300]}")
print("1.x path, tools:", [t["name"] for t in by[2]["result"]["tools"]])
print("1.x path, orbit_read view:", by[3]["result"]["content"][0]["text"].splitlines()[0])
print("1.x path, stderr:", err)
EOF
echo "--- 1.x's Settings-made MCP registration"
# What 1.x's Settings, AI generated: node <package>/src/mcp-server.js, the project in PROJECT_ROOT.
OLD_MCP="$W/prefix/node_modules/@starlove/orbit/src/mcp-server.js"
printf '%s\n%s\n%s\n%s\n' "$INIT" "$NOTE" "$LIST" "$CALL" | run env PROJECT_ROOT="$W/repo" timeout 10 node "$OLD_MCP" > "$W/mcp-1x-settings.out" 2> "$W/mcp-1x-settings.err" || true
python3 - "$W/mcp-1x-settings.out" "$W/mcp-1x-settings.err" <<'EOF'
import json, sys
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
by = {m.get("id"): m for m in lines}
err = open(sys.argv[2]).read().strip()
if 2 not in by:
    sys.exit(f"1.x's Settings-made registration didn't start: {err[:300]}")
print("1.x mcp-server.js, tools:", [t["name"] for t in by[2]["result"]["tools"]])
print("1.x mcp-server.js, orbit_read view:", by[3]["result"]["content"][0]["text"].splitlines()[0])
print("1.x mcp-server.js, stderr:", err)
EOF
echo "--- app"
# A server already on the port would answer for this build.
if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/"; then echo "port $PORT is already in use" >&2; exit 1; fi
# The server is backgrounded as its own subshell that execs it, so $! is the server itself; a
# backgrounded shell function would add a parent, and killing that leaves the server listening.
( cd "$W/elsewhere" && exec env -u ORBIT_ACCESS_TOKEN -u PROJECT_ROOT HOME="$W/home" DATA_DIR="$W/data" TMPDIR="$W" ORBIT_UPDATE_CHECK=0 "$ORBIT" run --port "$PORT" ) > "$W/run.log" 2>&1 &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null || true' EXIT
for _ in $(seq 1 50); do curl -sf "http://127.0.0.1:$PORT/api/health" > /dev/null && break; sleep 0.2; done
curl -s -o /dev/null -w "page %{http_code} %{content_type}\n" "http://127.0.0.1:$PORT/"
# The page's own script and stylesheet (hashed names), so a page that serves but loads nothing shows.
PAGE=$(curl -s "http://127.0.0.1:$PORT/")
APP_JS=$(printf '%s' "$PAGE" | grep -o 'src="\./js/app\.[^"]*\.js"' | sed 's/src="\.\///; s/"$//')
STYLES=$(printf '%s' "$PAGE" | grep -o 'href="\./styles\.[^"]*\.css"' | sed 's/href="\.\///; s/"$//')
curl -s -o /dev/null -w "script %{http_code} %{content_type} $APP_JS\n" "http://127.0.0.1:$PORT/$APP_JS"
curl -s -o /dev/null -w "styles %{http_code} %{content_type} $STYLES\n" "http://127.0.0.1:$PORT/$STYLES"
curl -s "http://127.0.0.1:$PORT/api/boards" | python3 -c 'import json,sys; print("boards", [b["slug"] for b in json.load(sys.stdin)["boards"]])'
curl -s -X POST "http://127.0.0.1:$PORT/api/cmd" -H 'content-type: application/json' -H 'x-orbit-agent-name: mini' -d '{"command":"card #1"}' | python3 -c 'import json,sys; print("cmd", json.load(sys.stdin)["text"].splitlines()[0])'
kill $SERVER; wait $SERVER 2>/dev/null || true
head -3 "$W/run.log"
echo "--- consumer"
mkdir -p "$W/consumer" && cd "$W/consumer"
cat > package.json <<'EOF'
{ "type": "module" }
EOF
ln -s "$W/prefix/node_modules" node_modules
cat > use.ts <<'EOF'
import { createOrbit, OrbitError, type OrbitClient, type Ticket } from "@starlove/orbit";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "@starlove/orbit/store/memory";
import { createOrbitApp } from "@starlove/orbit/http";
import { createHttpClient } from "@starlove/orbit/client";
import type { OrbitStore } from "@starlove/orbit/store";
const store: OrbitStore = createMemoryStore(new MemoryData());
const orbit = createOrbit({ store, blobs: createMemoryBlobStore() });
const app = createOrbitApp(orbit);
const client: OrbitClient = createHttpClient({ baseUrl: "http://orbit.test", fetch: (input, init) => app.fetch(new Request(input, init)) });
const made = await client.boards.create({ name: "Library" });
const tickets: Ticket[] = [];
console.log("library:", made.slug, tickets.length, new OrbitError("not_found").code);
EOF
cp use.ts use.mts
cat > tsconfig.json <<'EOF'
{ "compilerOptions": { "target": "es2023", "module": "nodenext", "moduleResolution": "nodenext", "strict": true, "noEmit": true, "skipLibCheck": false, "types": [], "lib": ["es2023", "dom"] }, "files": ["use.ts"] }
EOF
"$TSC" -p . && echo "consumer types: ok"
