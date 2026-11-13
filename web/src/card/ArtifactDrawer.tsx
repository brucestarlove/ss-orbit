// The artifact drawer: a card's linked markdown file, over the card's drawer.
// It slides in when opened (openArtifact), and out on its close button, its
// backdrop or Escape; Escape closes it alone, leaving the card open.

import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { useOrbit } from "../orbit/context.tsx";
import { CloseIcon } from "../ui/icons.tsx";
import { artifactStore, closeArtifact } from "./artifact.ts";

export function ArtifactDrawer() {
  const app = useOrbit();
  const store = artifactStore(app);
  const open = useStore(store, (s) => s.open);
  const title = useStore(store, (s) => s.title);
  const path = useStore(store, (s) => s.path);
  const body = useStore(store, (s) => s.body);
  // In the page (not hidden): from opening until the slide out has finished.
  const [present, setPresent] = useState(false);
  if (open && !present) setPresent(true);
  // The classes that slide it in go on a frame after it's in the page, so the move animates.
  const [slid, setSlid] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setSlid(open));
    if (open) return () => cancelAnimationFrame(frame);
    const timer = setTimeout(() => setPresent(false), 260);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      // Marked handled, so the app's Escape doesn't close the card under it too.
      event.preventDefault();
      closeArtifact(app);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [app, open]);

  const visible = open && slid;
  return (
    <>
      <div id="artifactDrawerBackdrop" className={`artifact-drawer-backdrop${visible ? " is-visible" : ""}`} hidden={!present} aria-hidden="true" onClick={() => closeArtifact(app)} />
      <aside id="artifactDrawer" className={`artifact-drawer${visible ? " is-open" : ""}`} hidden={!present} aria-label="Linked markdown artifact">
        <header className="artifact-drawer-header">
          <div className="artifact-drawer-title-block">
            <h2 id="artifactDrawerTitle" className="artifact-drawer-title">
              {title}
            </h2>
            <p id="artifactDrawerMeta" className="artifact-drawer-meta">
              {path}
            </p>
          </div>
          <button type="button" id="artifactDrawerCloseBtn" className="drawer-close artifact-drawer-close" aria-label="Close artifact" onClick={() => closeArtifact(app)}>
            <CloseIcon />
          </button>
        </header>
        <div id="artifactDrawerBody" className="artifact-drawer-body">
          {present && body.kind === "loading" ? <p className="artifact-drawer-loading">Loading artifact…</p> : null}
          {present && body.kind === "markdown" ? <article className="markdown-body artifact-markdown-body" dangerouslySetInnerHTML={{ __html: body.html }} /> : null}
          {present && body.kind === "error" ? <p className="artifact-drawer-error" dangerouslySetInnerHTML={{ __html: body.html }} /> : null}
        </div>
      </aside>
    </>
  );
}
