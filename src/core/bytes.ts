/**
 * Bytes without Node: base64 and SHA-256 over the Web platform's own
 * `crypto`, so the core runs the same on a server and in a browser tab.
 */

/** The platform's own encoder where it has one (`Uint8Array.prototype.toBase64`), which newer engines do. */
interface NativeBase64 {
  toBase64?: () => string;
}

/**
 * A server's own byte buffer, found on the global object and never imported,
 * so the same file still runs in a browser tab. It encodes and decodes many
 * times faster than `btoa` and `atob`, which matters where one process
 * serves many people.
 */
interface ByteBuffer extends Uint8Array {
  toString(encoding?: "base64"): string;
}
interface ByteBufferMaker {
  from(bytes: ArrayBufferLike, offset: number, length: number): ByteBuffer;
  from(text: string, encoding: "base64"): ByteBuffer;
}
const serverBuffer = (globalThis as { Buffer?: ByteBufferMaker }).Buffer;

/** Bytes per piece handed to `btoa`: a multiple of 3, so pieces join with no padding between them. */
const ENCODE_STEP = 3 * 8192;
/** Characters per piece handed to `atob`: a multiple of 4. */
const DECODE_STEP = 4 * 16384;

/**
 * Base64 by the platform's encoders, a piece at a time: an image of several
 * megabytes takes milliseconds and one string, where a loop over its bytes
 * took seconds and held everyone else's requests while it ran.
 */
export function toBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & NativeBase64).toBase64;
  if (typeof native === "function") return native.call(bytes);
  if (serverBuffer) return serverBuffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += ENCODE_STEP) {
    parts.push(btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + ENCODE_STEP) as unknown as number[])));
  }
  return parts.join("");
}

/** Decodes base64, skipping anything outside its alphabet (line breaks, a data: prefix's tail). */
export function fromBase64(text: string): Uint8Array {
  // Padding goes first, so text that is otherwise clean (the usual case) is never copied.
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 61) end -= 1;
  let clean = end === text.length ? text : text.slice(0, end);
  // The server's decoder first, on the text as it is: when every character counted (the bytes come
  // to three for every four characters), nothing was outside the alphabet and there is nothing to
  // strip. It reads `-` and `_` as another alphabet's letters, so text with either goes the long way.
  if (serverBuffer && !clean.includes("-") && !clean.includes("_")) {
    const decoded = serverBuffer.from(clean, "base64");
    if (decoded.length === Math.floor((clean.length * 3) / 4)) return new Uint8Array(decoded);
  }
  if (/[^A-Za-z0-9+/]/.test(clean)) clean = clean.replace(/[^A-Za-z0-9+/]/g, "");
  // A lone last character carries no whole byte.
  if (clean.length % 4 === 1) clean = clean.slice(0, -1);
  // A copy on its own memory: the server's buffers share theirs.
  if (serverBuffer) return new Uint8Array(serverBuffer.from(clean, "base64"));
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let length = 0;
  for (let i = 0; i < clean.length; i += DECODE_STEP) {
    let piece = clean.slice(i, i + DECODE_STEP);
    if (piece.length % 4) piece += "=".repeat(4 - (piece.length % 4));
    const binary = atob(piece);
    for (let k = 0; k < binary.length; k += 1) out[length++] = binary.charCodeAt(k);
  }
  return out.subarray(0, length);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  // A copy on its own ArrayBuffer, which the DOM's typings of digest() require.
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function fromUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}
