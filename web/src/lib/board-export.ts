// Every board as one ZIP of `.orbit.json` snapshots, downloaded: the board
// menu's Export All and Settings' "Back up all boards". And reading such an
// archive (or one snapshot) back for Import.

import type { ImportResult } from "../../../src/core/snapshots.ts";
import type { OrbitApp } from "../orbit/app.ts";
import { toast } from "../ui/toast.ts";

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit += 1) {
    crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return crc >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function writeUint16(bytes: number[], value: number): void {
  bytes.push(value & 0xff, (value >>> 8) & 0xff);
}

function writeUint32(bytes: number[], value: number): void {
  bytes.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
}

function zipDateTime(date = new Date()): { time: number; date: number } {
  return {
    time:
      ((date.getHours() & 0x1f) << 11) |
      ((date.getMinutes() & 0x3f) << 5) |
      (Math.floor(date.getSeconds() / 2) & 0x1f),
    date:
      (((date.getFullYear() - 1980) & 0x7f) << 9) |
      (((date.getMonth() + 1) & 0xf) << 5) |
      (date.getDate() & 0x1f)
  };
}

export function createZip(files: { name: string; content: string }[]): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array<ArrayBuffer>[] = [];
  const centralParts: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  const timestamp = zipDateTime();

  files.forEach((file) => {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const checksum = crc32(dataBytes);
    const localHeader: number[] = [];
    writeUint32(localHeader, 0x04034b50);
    writeUint16(localHeader, 20);
    writeUint16(localHeader, 0x0800);
    writeUint16(localHeader, 0);
    writeUint16(localHeader, timestamp.time);
    writeUint16(localHeader, timestamp.date);
    writeUint32(localHeader, checksum);
    writeUint32(localHeader, dataBytes.length);
    writeUint32(localHeader, dataBytes.length);
    writeUint16(localHeader, nameBytes.length);
    writeUint16(localHeader, 0);
    localParts.push(new Uint8Array(localHeader), nameBytes, dataBytes);

    const centralHeader: number[] = [];
    writeUint32(centralHeader, 0x02014b50);
    writeUint16(centralHeader, 20);
    writeUint16(centralHeader, 20);
    writeUint16(centralHeader, 0x0800);
    writeUint16(centralHeader, 0);
    writeUint16(centralHeader, timestamp.time);
    writeUint16(centralHeader, timestamp.date);
    writeUint32(centralHeader, checksum);
    writeUint32(centralHeader, dataBytes.length);
    writeUint32(centralHeader, dataBytes.length);
    writeUint16(centralHeader, nameBytes.length);
    writeUint16(centralHeader, 0);
    writeUint16(centralHeader, 0);
    writeUint16(centralHeader, 0);
    writeUint16(centralHeader, 0);
    writeUint32(centralHeader, 0);
    writeUint32(centralHeader, offset);
    centralParts.push(new Uint8Array(centralHeader), nameBytes);

    offset += localHeader.length + nameBytes.length + dataBytes.length;
  });

  const centralOffset = offset;
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const endHeader: number[] = [];
  writeUint32(endHeader, 0x06054b50);
  writeUint16(endHeader, 0);
  writeUint16(endHeader, 0);
  writeUint16(endHeader, files.length);
  writeUint16(endHeader, files.length);
  writeUint32(endHeader, centralSize);
  writeUint32(endHeader, centralOffset);
  writeUint16(endHeader, 0);

  return new Blob([...localParts, ...centralParts, new Uint8Array(endHeader)], { type: "application/zip" });
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function safeExportName(board: { slug?: string; name?: string; id?: string } | null | undefined, usedNames: Set<string>): string {
  const base = (board?.slug || board?.name || board?.id || "board")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "board";
  let name = `${base}.orbit.json`;
  let suffix = 2;
  while (usedNames.has(name)) {
    name = `${base}-${suffix}.orbit.json`;
    suffix += 1;
  }
  usedNames.add(name);
  return name;
}

/** Downloads every board as one ZIP; false when there are none. A failed export throws. */
export async function exportAllBoards(app: OrbitApp, { includeAttachments = false }: { includeAttachments?: boolean } = {}): Promise<boolean> {
  const boards = app.board.getState().data?.boards ?? [];
  if (!boards.length) {
    toast.error("No boards to export");
    return false;
  }
  const usedNames = new Set<string>();
  const files: { name: string; content: string }[] = [];
  for (const board of boards) {
    const snapshot = await app.client.boards.export(board.id, { include_attachments: includeAttachments });
    files.push({ name: safeExportName(board, usedNames), content: JSON.stringify(snapshot, null, 2) });
  }
  const date = new Date().toISOString().slice(0, 10);
  downloadBlob(`orbit-boards-${date}${includeAttachments ? ".with-images" : ""}.zip`, createZip(files));
  toast.success(`Exported ${files.length} board${files.length === 1 ? "" : "s"}`);
  return true;
}

/** Settings' "Back up all boards": every board with its images, so the ZIP restores them whole. */
export function backUpAllBoards(app: OrbitApp): Promise<boolean> {
  return exportAllBoards(app, { includeAttachments: true });
}

async function inflateZipEntry(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof DecompressionStream === "undefined") throw new Error("Compressed ZIP entries are not supported in this browser.");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export type Snapshot = Record<string, unknown> & { board: { id?: string; slug?: string; name?: string } };

export function parseSnapshotText(text: string, filename = "snapshot"): Snapshot {
  if (text.trimStart().startsWith("<")) throw new Error(`${filename} looks like HTML instead of JSON.`);
  try {
    const snapshot = JSON.parse(text) as Partial<Snapshot> | null;
    if (!snapshot?.board) throw new Error("snapshot_missing_board");
    return snapshot as Snapshot;
  } catch (error) {
    throw new Error(`${filename}: ${error instanceof Error ? error.message : "invalid JSON"}`);
  }
}

async function readZipSnapshots(file: File): Promise<Snapshot[]> {
  const buffer = await file.arrayBuffer();
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder();
  const snapshots: Snapshot[] = [];
  let offset = 0;
  while (offset + 30 <= bytes.length) {
    const signature = view.getUint32(offset, true);
    if (signature === 0x02014b50 || signature === 0x06054b50) break;
    if (signature !== 0x04034b50) throw new Error("Invalid ZIP archive.");
    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const dataEnd = dataStart + compressedSize;
    if (flags & 0x0008) throw new Error("ZIP entries with data descriptors are not supported.");
    if (dataEnd > bytes.length) throw new Error("Invalid ZIP archive.");
    const name = decoder.decode(bytes.slice(nameStart, nameStart + nameLength));
    if (!name.endsWith("/")) {
      if (!name.toLowerCase().endsWith(".orbit.json")) throw new Error("ZIP imports may contain only .orbit.json files.");
      const compressed = bytes.slice(dataStart, dataEnd);
      const data = method === 0 ? compressed : method === 8 ? await inflateZipEntry(compressed) : null;
      if (!data) throw new Error("Unsupported ZIP compression method.");
      snapshots.push(parseSnapshotText(decoder.decode(data), name));
    }
    offset = dataEnd;
  }
  if (!snapshots.length) throw new Error("ZIP archive did not contain any .orbit.json snapshots.");
  return snapshots;
}

/** The snapshots in a chosen file: an Export All ZIP or one `.orbit.json`. */
export async function readImportSnapshots(file: File): Promise<Snapshot[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".zip")) return readZipSnapshots(file);
  if (name.endsWith(".orbit.json")) return [parseSnapshotText(await file.text(), file.name)];
  throw new Error("Choose a .zip archive or a single .orbit.json snapshot.");
}

/** What imports left out or changed, as one sentence to add to their message, or "" when nothing was. */
export function importNotes(results: readonly Pick<ImportResult, "images_kept_as_downloads" | "cross_board_links_dropped">[]): string {
  const downloads = results.reduce((sum, result) => sum + (result.images_kept_as_downloads || 0), 0);
  const dropped = results.reduce((sum, result) => sum + (result.cross_board_links_dropped || 0), 0);
  const parts = [
    downloads ? `${String(downloads)} image${downloads === 1 ? " is" : "s are"} kept as a file to download (SVG, or not an image Orbit shows)` : "",
    dropped ? `${String(dropped)} link${dropped === 1 ? "" : "s"} to cards on other boards didn't come` : ""
  ].filter(Boolean);
  return parts.length ? `. ${parts.join("; ")}.` : "";
}
