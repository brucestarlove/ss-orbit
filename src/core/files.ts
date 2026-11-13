/**
 * Images on cards, and the markdown files a card links to (a plan, a report).
 * Their bytes live in the BlobStore: images under `attachments/`, markdown
 * under `artifacts/`. Bytes are written before the record that names them and
 * removed after the record is gone, so a failure leaves an unused file, never
 * a card whose image has no bytes.
 */

import { ARTIFACTS } from "./card-paths.ts";
import { DOWNLOAD_TYPE, IMAGE_EXTENSIONS, isShownImage, unsupportedTypeMessage } from "./image-types.ts";
import { fromBase64, fromUtf8, sha256Hex, toBase64, utf8 } from "./bytes.ts";
import { isAgent } from "./context.ts";
import type { BoardCtx } from "./context.ts";
import { OrbitError } from "./errors.ts";
import { record, touchTicket } from "./history.ts";
import type { Attachment, Id } from "./model.ts";
import { ticketOn } from "./tickets.ts";
import { asText } from "./text.ts";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_MARKDOWN_BYTES = 512 * 1024;

export { DOWNLOAD_TYPE, isShownImage, unsupportedTypeMessage } from "./image-types.ts";

const startsWith = (bytes: Uint8Array, prefix: readonly number[], at = 0): boolean => prefix.every((byte, i) => bytes[at + i] === byte);
const ascii = (text: string): number[] => Array.from(text, (ch) => ch.charCodeAt(0));

/** The image type the bytes themselves say, from their first bytes, or null when they look like none Orbit keeps. */
export function sniffImage(bytes: Uint8Array): string | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, ascii("GIF87a")) || startsWith(bytes, ascii("GIF89a"))) return "image/gif";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "image/webp";
  if (startsWith(bytes, ascii("BM"))) return "image/bmp";
  if (startsWith(bytes, ascii("ftyp"), 4) && (startsWith(bytes, ascii("avif"), 8) || startsWith(bytes, ascii("avis"), 8))) return "image/avif";
  const head = fromUtf8(bytes.subarray(0, 1024)).replace(/^\uFEFF/, "").trimStart();
  if (head.startsWith("<") && /<svg[\s>]/i.test(fromUtf8(bytes.subarray(0, 64 * 1024)))) return "image/svg+xml";
  return null;
}

function imageMime(value: unknown): string {
  const mime = (asText(value ?? "").split(";")[0] ?? "").trim().toLowerCase();
  if (!IMAGE_EXTENSIONS.has(mime)) throw new OrbitError("unsupported_attachment_type", { message: unsupportedTypeMessage(mime) });
  return mime;
}

function safeOriginalName(value: unknown): string {
  const name = asText(value || "image").replace(/[\0\r\n]/g, "").trim();
  return name.slice(0, 240) || "image";
}

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

function storedPathFor(ticketId: Id, attachmentId: Id, mime: string, originalName: string): string {
  const fromName = extensionOf(originalName);
  const shown = IMAGE_EXTENSIONS.get(mime);
  const ext = shown ? (fromName === shown || (mime === "image/jpeg" && fromName === ".jpeg") ? fromName : shown) : ".bin";
  return `tickets/${ticketId}/${attachmentId}${ext}`;
}

/**
 * The type an imported or migrated image is stored as: the type its bytes
 * say when that is one Orbit shows, whatever the file claimed; otherwise (an
 * SVG, bytes no image type matches, or bytes that aren't what they claim)
 * `DOWNLOAD_TYPE`, so the file is kept but only ever offered as a download.
 * Without bytes, the type it claims, when Orbit shows that type.
 */
export function storedImageType(declared: unknown, bytes: Uint8Array | null): string {
  if (bytes) {
    const sniffed = sniffImage(bytes);
    return sniffed && isShownImage(sniffed) ? sniffed : DOWNLOAD_TYPE;
  }
  const mime = (asText(declared ?? "").split(";")[0] ?? "").trim().toLowerCase();
  return isShownImage(mime) ? mime : DOWNLOAD_TYPE;
}

const blobPath = (attachment: Pick<Attachment, "stored_path">): string => `attachments/${attachment.stored_path}`;

export interface AttachmentView extends Attachment {
  missing: boolean;
  /** True when Orbit won't show it as an image (an SVG, or a type it can't vouch for): the app offers it as a file to download. */
  download_only: boolean;
  content_url: string | null;
  filesystem_size_bytes: number | null;
}

async function viewOf(c: BoardCtx, attachment: Attachment): Promise<AttachmentView> {
  const size = await c.blobs.size(c.board.id, blobPath(attachment)).catch(() => null);
  const missing = size === null;
  return {
    ...attachment,
    missing,
    download_only: !isShownImage(attachment.mime_type),
    content_url: missing ? null : `/api/tickets/${encodeURIComponent(attachment.ticket_id)}/attachments/${encodeURIComponent(attachment.id)}/content`,
    filesystem_size_bytes: size
  };
}

export async function listAttachments(c: BoardCtx, ticketId: Id): Promise<{ attachments: AttachmentView[] }> {
  const attachments = await c.data.read(async (r) => {
    await ticketOn(r, ticketId);
    return r.attachments.list(ticketId);
  });
  return { attachments: await Promise.all(attachments.map((attachment) => viewOf(c, attachment))) };
}

/** An image's bytes and type, and its name. A type Orbit won't show comes back as `DOWNLOAD_TYPE`, with `download_only` set. */
export async function attachmentContent(c: BoardCtx, ticketId: Id, attachmentId: Id): Promise<{ bytes: Uint8Array; mime_type: string; download_only: boolean; original_name: string }> {
  const attachment = await c.data.read(async (r) => {
    await ticketOn(r, ticketId);
    return r.attachments.get(attachmentId);
  });
  if (attachment?.ticket_id !== ticketId) throw new OrbitError("attachment_not_found");
  const bytes = await c.blobs.get(c.board.id, blobPath(attachment));
  if (!bytes) throw new OrbitError("attachment_file_missing");
  const shown = isShownImage(attachment.mime_type);
  return { bytes, mime_type: shown ? attachment.mime_type : DOWNLOAD_TYPE, download_only: !shown, original_name: attachment.original_name };
}

/** Adds an image to a card. Its bytes must be the type it says: a PNG named image/jpeg is refused. */
export async function createAttachment(c: BoardCtx, ticketId: Id, input: { bytes: Uint8Array; mime_type?: unknown; original_name?: unknown }): Promise<AttachmentView> {
  await c.data.read((r) => ticketOn(r, ticketId));
  const mime = imageMime(input.mime_type);
  const bytes = input.bytes;
  if (bytes.length === 0) throw new OrbitError("empty_attachment");
  if (bytes.length > MAX_IMAGE_BYTES) throw new OrbitError("attachment_too_large");
  if (sniffImage(bytes) !== mime) throw new OrbitError("attachment_type_mismatch", { message: `These bytes aren't ${mime}.` });
  const originalName = safeOriginalName(input.original_name);
  const id = c.ids.next();
  const storedPath = storedPathFor(ticketId, id, mime, originalName);
  const sha256 = await sha256Hex(bytes);
  await c.blobs.put(c.board.id, `attachments/${storedPath}`, bytes, { exclusive: true });
  try {
    const attachment = await c.data.write(async (w) => {
      const ticket = await ticketOn(w, ticketId);
      const at = c.clock.now();
      const made: Attachment = { id, ticket_id: ticketId, board_id: c.board.id, original_name: originalName, stored_path: storedPath, mime_type: mime, size_bytes: bytes.length, sha256, created_by: c.actor.name, created_at: at };
      await w.attachments.insert(made);
      await w.tickets.update(ticketId, { updated_at: at });
      await record(w, c, "attachment_created", ticketId, { attachment_id: id, original_name: originalName, mime_type: mime, size_bytes: bytes.length, sha256 });
      await touchTicket(w, ticket.parent_ticket_id, at);
      return made;
    });
    c.changed(c.board.id);
    return await viewOf(c, attachment);
  } catch (error) {
    await c.blobs.remove(c.board.id, `attachments/${storedPath}`).catch(() => undefined);
    throw error;
  }
}

export async function deleteAttachment(c: BoardCtx, ticketId: Id, attachmentId: Id): Promise<{ ok: true; deleted_id: Id }> {
  const removed = await c.data.write(async (w) => {
    const ticket = await ticketOn(w, ticketId);
    const attachment = await w.attachments.get(attachmentId);
    if (attachment?.ticket_id !== ticketId) throw new OrbitError("attachment_not_found");
    await w.attachments.remove(attachmentId);
    const at = c.clock.now();
    await w.tickets.update(ticketId, { updated_at: at });
    await record(w, c, "attachment_deleted", ticketId, { attachment_id: attachmentId, original_name: attachment.original_name });
    await touchTicket(w, ticket.parent_ticket_id, at);
    return attachment;
  });
  await c.blobs.remove(c.board.id, blobPath(removed)).catch(() => undefined);
  c.changed(c.board.id);
  return { ok: true, deleted_id: attachmentId };
}

/** An image as an export carries it: its bytes as base64 when asked for and present. */
export async function exportedAttachment(c: BoardCtx, attachment: Attachment, includeBytes: boolean): Promise<AttachmentView & { data_base64: string | null; included: boolean }> {
  const view = await viewOf(c, attachment);
  if (!includeBytes || view.missing) return { ...view, data_base64: null, included: false };
  const bytes = await c.blobs.get(c.board.id, blobPath(attachment));
  if (!bytes) return { ...view, missing: true, content_url: null, filesystem_size_bytes: null, data_base64: null, included: false };
  return { ...view, data_base64: toBase64(bytes), included: true, missing: false };
}

/**
 * An image an import brings, its bytes stored when it carries them; the
 * record to write. Its bytes are sniffed as an upload's are, and stored under
 * `storedImageType`: an SVG or a file that isn't what it says is kept as a
 * download only.
 */
export async function importedAttachment(c: BoardCtx, row: Record<string, unknown>, ticketId: Id): Promise<Attachment> {
  const id = typeof row.id === "string" && row.id ? row.id : c.ids.next();
  const bytes = typeof row.data_base64 === "string" && row.data_base64 ? fromBase64(row.data_base64) : null;
  if (bytes && bytes.length > MAX_IMAGE_BYTES) throw new OrbitError("attachment_too_large");
  const mime = storedImageType(row.mime_type || "image/png", bytes);
  const originalName = safeOriginalName(row.original_name);
  const storedPath = storedPathFor(ticketId, id, mime, originalName);
  let size = Number(row.size_bytes || 0);
  let sha = asText(row.sha256 || "");
  if (bytes) {
    size = bytes.length;
    sha = await sha256Hex(bytes);
    await c.blobs.put(c.board.id, `attachments/${storedPath}`, bytes);
  }
  return {
    id,
    ticket_id: ticketId,
    board_id: c.board.id,
    original_name: originalName,
    stored_path: storedPath,
    mime_type: mime,
    size_bytes: size,
    sha256: sha,
    created_by: typeof row.created_by === "string" && row.created_by ? row.created_by : "import",
    created_at: typeof row.created_at === "string" && row.created_at ? row.created_at : c.clock.now()
  };
}

// Markdown artifacts

const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown", ".txt"]);


function cleanArtifactPath(value: unknown): string {
  const text = asText(value ?? "").trim();
  if (!text || text.includes("\0")) throw new OrbitError("artifact_path_required");
  return text.replace(/\\/g, "/");
}

function markdownName(value: unknown): string {
  const raw = cleanArtifactPath(value || "artifact.md");
  const name = (raw.split("/").pop() ?? "").replace(/[^A-Za-z0-9._-]+/g, "-") || "artifact.md";
  if (!MARKDOWN_EXTENSIONS.has(extensionOf(name))) throw new OrbitError("unsupported_artifact_type");
  return name;
}

export interface StoredArtifact {
  ticket_id: Id;
  /** Relative to the board's artifacts. */
  path: string;
  /** Where the file is on this machine, for the person's own app; never for an agent. */
  absolute_path?: string;
  size_bytes: number;
}

/** Saves markdown for a card (a plan, a report) beside the board: `tickets/<card id>/<name>.md`. */
export async function writeArtifact(c: BoardCtx, ticketId: Id, input: { filename?: unknown; path?: unknown; content?: unknown }): Promise<StoredArtifact> {
  const ticket = await c.data.read((r) => ticketOn(r, ticketId));
  const bytes = utf8(asText(input.content ?? ""));
  if (bytes.length > MAX_MARKDOWN_BYTES) throw new OrbitError("artifact_too_large");
  const path = `tickets/${ticket.id}/${markdownName(input.filename || input.path || "artifact.md")}`;
  await c.blobs.put(c.board.id, ARTIFACTS + path, bytes);
  return withLocation(c, { ticket_id: ticket.id, path, size_bytes: bytes.length });
}

function withLocation<T extends { path: string }>(c: BoardCtx, answer: T): T & { absolute_path?: string } {
  if (isAgent(c.actor) || !c.blobs.location) return answer;
  return { ...answer, absolute_path: c.blobs.location(c.board.id, ARTIFACTS + answer.path) };
}

/** The path inside the board's artifacts that `requested` names: relative to them, or this machine's full path to one. */
function artifactPath(c: BoardCtx, requested: string): string {
  let path = requested;
  const root = c.blobs.location?.(c.board.id, ARTIFACTS.slice(0, -1));
  if (root && (path === root || path.startsWith(`${root}/`))) path = path.slice(root.length + 1);
  else if (/^([a-z]:)?\//i.test(path)) throw new OrbitError("artifact_path_outside_allowed_roots");
  path = path.replace(/^(\.\/)+/, "");
  if (path.startsWith(ARTIFACTS)) path = path.slice(ARTIFACTS.length);
  if (!path || path.split("/").some((segment) => segment === ".." || segment === "." || segment === "")) throw new OrbitError("artifact_path_outside_allowed_roots");
  return path;
}

/** Reads a markdown file in the board's artifacts. */
export async function readArtifact(c: BoardCtx, ticketId: Id, requested: unknown): Promise<StoredArtifact & { content: string }> {
  const ticket = await c.data.read((r) => ticketOn(r, ticketId));
  const path = artifactPath(c, cleanArtifactPath(requested));
  if (!MARKDOWN_EXTENSIONS.has(extensionOf(path))) throw new OrbitError("unsupported_artifact_type");
  const bytes = await c.blobs.get(c.board.id, ARTIFACTS + path);
  if (!bytes) throw new OrbitError("artifact_not_found");
  if (bytes.length > MAX_MARKDOWN_BYTES) throw new OrbitError("artifact_too_large");
  return { ...withLocation(c, { ticket_id: ticket.id, path, size_bytes: bytes.length }), content: fromUtf8(bytes) };
}
