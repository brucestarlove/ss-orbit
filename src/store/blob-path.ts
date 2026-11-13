/**
 * The rule every BlobStore applies to paths: relative, POSIX-style, and
 * inside the board. Shared so every adapter refuses the same paths.
 */

import { OrbitError } from "../core/errors.ts";

/** Refuses an empty or absolute path, a backslash or NUL, and any empty, `.` or `..` segment, with `invalid_blob_path`. */
export function checkBlobPath(path: string): void {
  const segments = path.split("/");
  const bad = path === "" || path.includes("\\") || path.includes("\0") || segments.some((segment) => segment === "" || segment === "." || segment === "..");
  if (bad) throw new OrbitError("invalid_blob_path");
}
