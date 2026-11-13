// What every case group shares: an Orbit started fresh for the group, seeded,
// and a recorder that sends a request and keeps its normalised answer.

import { createHash } from "node:crypto";
import { freePortIn, orbitPackageRoot, runOrbit, scratch, startOrbit } from "../support/orbit-under-test.mjs";
import { Normaliser } from "./normalise.mjs";
import { seed, tick } from "./seed.mjs";

// The contract suite's own ports (13790-13799 are this suite's and the bench's).
export const PORTS = [13790, 13799];

export const PERSON = { "content-type": "application/json" };
export const agent = (name) => ({ "content-type": "application/json", "x-orbit-actor-type": "agent", "x-orbit-agent-name": name });

// Request headers worth recording: the ones that change who Orbit thinks is asking.
const REQUEST_HEADERS = ["x-orbit-actor-type", "x-orbit-agent-name", "x-orbit-actor-name", "origin", "sec-fetch-site", "x-forwarded-host", "x-forwarded-proto", "last-event-id", "content-type", "x-file-name"];
// Response headers that are part of the answer.
const RESPONSE_HEADERS = ["content-type", "cache-control", "content-disposition"];

export class Group {
  constructor(name) {
    this.name = name;
    this.records = [];
  }

  async start({ env = {}, seeded = true } = {}) {
    this.box = scratch(`contract-${this.name}`);
    const port = await freePortIn(...PORTS);
    this.orbit = await startOrbit({ box: this.box, port, env });
    this.base = this.orbit.base;
    const version = (await runOrbit(["-v"], { box: this.box })).stdout.trim();
    this.norm = new Normaliser({
      paths: { data: this.box.data, home: this.box.home, work: this.box.work, scratch: this.box.root, app: orbitPackageRoot() },
      ports: [port],
      version
    });
    this.names = seeded ? await seed(this.base) : null;
    return this;
  }

  async stop() {
    await this.orbit?.stop();
    this.box?.remove();
  }

  /** Keep one record, normalised. */
  keep(record, options) {
    this.records.push(this.norm.value(record, options));
  }

  /** Send an HTTP request to the Orbit under test and record its answer. */
  async http(name, method, path, { body, headers = PERSON, raw } = {}) {
    await tick();
    const sent = raw ?? (body === undefined ? undefined : JSON.stringify(body));
    const response = await fetch(`${this.base}${path}`, { method, headers, body: sent });
    const answer = await answerOf(response);
    const request = { method, path };
    const shown = Object.fromEntries(Object.entries(headers).filter(([key]) => REQUEST_HEADERS.includes(key.toLowerCase()) && key.toLowerCase() !== "content-type"));
    if (Object.keys(shown).length) request.headers = shown;
    if (body !== undefined) request.body = body;
    else if (raw !== undefined) request.raw = Buffer.isBuffer(raw) ? describeBytes(raw) : String(raw);
    this.keep({ name, request, ...answer });
    return answer;
  }

  result() {
    return this.records;
  }
}

export function describeBytes(bytes) {
  return { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}

export async function answerOf(response) {
  const headers = {};
  for (const key of RESPONSE_HEADERS) {
    const value = response.headers.get(key);
    if (value !== null) headers[key] = value;
  }
  const type = response.headers.get("content-type") || "";
  const bytes = Buffer.from(await response.arrayBuffer());
  let body;
  if (/json/.test(type)) {
    const text = bytes.toString("utf8");
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { unparsed: text };
    }
  } else if (/^text\/|javascript|xml|markdown/.test(type)) body = bytes.toString("utf8");
  else body = bytes.length ? describeBytes(bytes) : "";
  return { status: response.status, headers, body };
}
