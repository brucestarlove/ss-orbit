// Every answer a contract case records passes through here, so what varies
// between runs (ids, times, ports, versions, scratch paths, process ids) is
// replaced in one place and everything else is compared as it is.

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?/g;
// A comment's stamp, as "YYYY-MM-DD HH:MM".
const DATE_TIME = /\b\d{4}-\d{2}-\d{2} \d{2}:\d{2}\b/g;
const DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
// `changes` prints "10-27 23:39".
const SHORT_WHEN = /\b\d{2}-\d{2} \d{2}:\d{2}\b/g;
// `orbit run -d` prints the process it started.
const PID = /\b(PID: |kill )(\d+)\b/g;
const SHA256 = /\b[0-9a-f]{64}\b/g;

// Values that look like dates but are names: MCP protocol versions.
const VERBATIM = new Set(["protocolVersion"]);

export class Normaliser {
  /**
   * @param {{ paths?: Record<string, string>, port?: number, ports?: number[], version?: string }} options
   *   paths: placeholder name -> absolute path (longest replaced first)
   */
  constructor({ paths = {}, ports = [], version } = {}) {
    this.ids = new Map();
    this.paths = Object.entries(paths)
      .filter(([, path]) => path)
      .sort((a, b) => b[1].length - a[1].length);
    this.ports = ports.filter(Boolean);
    this.version = version;
    this.pids = new Map();
  }

  addPort(port) {
    if (port && !this.ports.includes(port)) this.ports.push(port);
  }

  id(raw) {
    const key = raw.toLowerCase();
    if (!this.ids.has(key)) this.ids.set(key, `<id:${this.ids.size + 1}>`);
    return this.ids.get(key);
  }

  pid(raw) {
    if (!this.pids.has(raw)) this.pids.set(raw, `<pid:${this.pids.size + 1}>`);
    return this.pids.get(raw);
  }

  text(value) {
    let text = String(value);
    for (const [name, path] of this.paths) text = text.split(path).join(`<${name}>`);
    text = text.replace(UUID, (raw) => this.id(raw));
    text = text.replace(PID, (_, lead, pid) => `${lead}${this.pid(pid)}`);
    text = text.replace(ISO_TIME, "<time>");
    text = text.replace(DATE_TIME, "<when>");
    text = text.replace(DATE, "<date>");
    text = text.replace(SHORT_WHEN, "<when>");
    for (const port of this.ports) {
      text = text.replace(new RegExp(`(127\\.0\\.0\\.1|localhost|\\[::1\\]):${port}\\b`, "g"), "$1:<port>");
    }
    if (this.version) {
      const escaped = this.version.replace(/\./g, "\\.");
      text = text.replace(new RegExp(`(?<![\\d.])${escaped}(?![\\d.])`, "g"), "<version>");
    }
    return text;
  }

  /**
   * A JSON value with every string normalised and object keys sorted (the
   * API's shapes are its contract, not the order it writes keys in), unless
   * `keepOrder` is set: the MCP tool list keeps the server's order, since
   * that order is what a model reads.
   */
  value(value, { keepOrder = false, key } = {}) {
    if (typeof value === "string") return VERBATIM.has(key) ? value : this.text(value);
    if (typeof value === "number" && key && /(^|_)(port)$/.test(key) && this.ports.includes(value)) return "<port>";
    if (typeof value === "number" && key && /(^|_)pid$/.test(key)) return this.pid(String(value));
    if (typeof value === "number" && key && /(^|_)(ms|at_ms|mtime_ms|elapsed_ms|uptime)$/.test(key)) return "<ms>";
    if (Array.isArray(value)) return untie(value).map((item) => this.value(item, { keepOrder }));
    if (value && typeof value === "object") {
      const keys = keepOrder ? Object.keys(value) : Object.keys(value).sort();
      const out = {};
      for (const k of keys) out[this.text(k)] = this.value(value[k], { keepOrder, key: k });
      return out;
    }
    return value;
  }
}

/**
 * Orbit lists cards by their last change, newest first, and breaks a tie by
 * id. Ids are random, and a card shares its stamp with its epic (a child's
 * change touches its parent in the same write), so tied cards could list
 * either way from one run to the next. Within a run of equal stamps this
 * puts them in card-number order; every other order is kept as Orbit gave it.
 */
function untie(list) {
  const cards = list.length > 1 && list.every((item) => item && typeof item === "object" && "number" in item && typeof item.updated_at === "string");
  if (!cards) return list;
  const out = [];
  let run = [];
  const flush = () => {
    out.push(...run.sort((a, b) => a.number - b.number));
    run = [];
  };
  for (const item of list) {
    if (run.length && run[0].updated_at !== item.updated_at) flush();
    run.push(item);
  }
  flush();
  return out;
}

/** Hashes of bytes that vary by build (none today) can be masked by callers; content hashes stay. */
export const PATTERNS = { UUID, ISO_TIME, DATE, SHORT_WHEN, SHA256 };

/**
 * Fixture files keep long text readable: a string with line breaks becomes
 * { "lines": [...] }. Comparison is on this serialised form.
 */
export function readable(value) {
  if (typeof value === "string" && value.includes("\n")) return { lines: value.split("\n") };
  if (Array.isArray(value)) return value.map(readable);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = readable(v);
    return out;
  }
  return value;
}

export function serialise(records) {
  return `${JSON.stringify(readable(records), null, 2)}\n`;
}
