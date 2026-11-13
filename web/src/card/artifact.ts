// The artifact drawer's state: a markdown file a card links to (its AI plan's
// handoff, its work summary's report), read through Orbit and shown over the
// card. One per app, so two mounted board views never share one.

import { createStore } from "zustand/vanilla";
import type { StoreApi } from "zustand/vanilla";
import { isOrbitError } from "../../../src/core/errors.ts";
import { escapeHtml, renderMarkdown } from "../lib/format.ts";
import type { OrbitApp } from "../orbit/app.ts";
import { toast } from "../ui/toast.ts";

export type ArtifactBody = { kind: "loading" } | { kind: "markdown"; html: string } | { kind: "error"; html: string };

export interface ArtifactState {
  open: boolean;
  title: string;
  path: string;
  body: ArtifactBody;
  /** Bumped on each open, so a late answer for an earlier one is dropped. */
  seq: number;
}

const stores = new WeakMap<OrbitApp, StoreApi<ArtifactState>>();

export function artifactStore(app: OrbitApp): StoreApi<ArtifactState> {
  let store = stores.get(app);
  if (!store) {
    store = createStore<ArtifactState>(() => ({ open: false, title: "Artifact", path: "", body: { kind: "loading" }, seq: 0 }));
    stores.set(app, store);
  }
  return store;
}

export function closeArtifact(app: OrbitApp): void {
  artifactStore(app).setState({ open: false });
}

/** Why a file couldn't be read, with the Windows spelling of a WSL or Git Bash path. Escaped HTML. */
function localPathHint(path: string, error: unknown): string {
  const code = isOrbitError(error) ? error.code : error instanceof Error && error.message ? error.message : "Unable to load artifact";
  const parts = [escapeHtml(code)];
  if (code === "artifact_path_outside_allowed_roots" || code === "artifact_not_found") {
    parts.push(
      "<br><br>The Orbit server could not read that artifact path. If this webapp is hosted on another machine, the file needs to be stored on the hosted Orbit server or linked as a server-readable/repo-relative path."
    );
  }
  const mntDrive = /^\/mnt\/([a-z])\/(.+)$/i.exec(path);
  const slashDrive = /^\/([a-z])\/Users\/(.+)$/i.exec(path);
  if (mntDrive) {
    const drive = (mntDrive[1] ?? "").toUpperCase();
    parts.push(`<br><br>Windows spelling for this WSL path: <code>${escapeHtml(`${drive}:\\${(mntDrive[2] ?? "").replace(/\//g, "\\")}`)}</code>`);
  } else if (slashDrive) {
    const drive = (slashDrive[1] ?? "").toUpperCase();
    parts.push(`<br><br>Windows spelling for this path: <code>${escapeHtml(`${drive}:\\Users\\${(slashDrive[2] ?? "").replace(/\//g, "\\")}`)}</code>`);
  }
  return parts.join("");
}

/** Opens the drawer on a card's file. Answers whether it could be read, so the caller can ask for another path. */
export async function openArtifact(app: OrbitApp, { ticketId, path, title = "Linked artifact" }: { ticketId: string; path: string; title?: string }): Promise<boolean> {
  if (!ticketId || !path) return false;
  const store = artifactStore(app);
  const seq = store.getState().seq + 1;
  store.setState({ open: true, title, path, body: { kind: "loading" }, seq });
  try {
    const result = await app.call(() => app.client.artifacts.read(ticketId, path, app.hint()));
    if (store.getState().seq === seq) {
      const html = renderMarkdown(result.content || "") || `<p>${escapeHtml("Empty artifact.")}</p>`;
      store.setState({ path: result.path || path, body: { kind: "markdown", html } });
    }
    return true;
  } catch (error) {
    if (store.getState().seq === seq) store.setState({ body: { kind: "error", html: localPathHint(path, error) } });
    toast.error("Artifact could not be opened");
    return false;
  }
}
