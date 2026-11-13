// The board menu's Export pane: every board as one ZIP of snapshots, and
// Import from such a ZIP or one snapshot (a board with the same slug, or id,
// is replaced; any other is created).

import { useRef, useState } from "react";
import { exportAllBoards, importNotes, readImportSnapshots } from "../lib/board-export.ts";
import type { ImportResult } from "../../../src/core/snapshots.ts";
import type { OrbitApp } from "../orbit/app.ts";
import { useBoard, useOrbit } from "../orbit/context.tsx";
import { errorMessage, toast } from "../ui/toast.ts";

export function ExportPane() {
  const app = useOrbit();
  const boards = useBoard((s) => s.data?.boards ?? []);
  const [images, setImages] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const exportAll = (): void => {
    setExporting(true);
    exportAllBoards(app, { includeAttachments: images })
      .catch((error: unknown) => toast.error(`Export failed: ${errorMessage(error)}`))
      .finally(() => setExporting(false));
  };

  const importFile = (chosen: File): void => {
    setImporting(true);
    importBoards(app, chosen)
      .catch((error: unknown) => toast.error(`Import failed: ${errorMessage(error)}`))
      .finally(() => {
        if (file.current) file.current.value = "";
        setImporting(false);
      });
  };

  return (
    <div className="menu-flyout-section menu-flyout-section--export">
      {boards.length ? <p className="menu-flyout-copy">Export every board as Orbit snapshots in a ZIP archive.</p> : null}
      <label className="orbit-check menu-flyout-toggle">
        <input type="checkbox" id="exportAllBoardImages" checked={images} onChange={(event) => setImages(event.currentTarget.checked)} />
        <span className="orbit-check-box" aria-hidden="true">
          <svg viewBox="0 0 16 16" className="orbit-check-tick">
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
        </span>
        <span className="menu-flyout-toggle-text">Include attached images</span>
      </label>
      {boards.length ? (
        <div className="menu-flyout-actions-row">
          <button type="button" id="exportAllBoards" disabled={exporting} onClick={exportAll}>
            {exporting ? "Exporting..." : "Export All"}
          </button>
        </div>
      ) : null}
      <div className="menu-flyout-divider" aria-hidden="true" />
      <section className="menu-flyout-danger-section" aria-label="Import All">
        <h3 className="menu-flyout-danger-heading">Import boards</h3>
        <p className="menu-flyout-danger-copy">
          Choose an Orbit .orbit.json snapshot or an Export All ZIP.{boards.length ? " Matching slugs replace existing boards; back them up first." : " Your boards will be created here."}
        </p>
        <div className="menu-flyout-actions-row">
          <input
            ref={file}
            type="file"
            id="importAllBoardsFile"
            className="import-file-input"
            accept=".zip,.orbit.json,application/zip"
            aria-label="Choose an export to import"
            onChange={(event) => {
              const chosen = event.currentTarget.files?.[0];
              if (chosen) importFile(chosen);
            }}
          />
          <button type="button" id="importAllBoards" disabled={importing} onClick={() => file.current?.click()}>
            {importing ? "Importing..." : "Choose export…"}
          </button>
        </div>
      </section>
    </div>
  );
}

/** Imports each snapshot of a file: a board with the same slug (or id) is replaced, any other is created. */
async function importBoards(app: OrbitApp, chosen: File): Promise<void> {
  const snapshots = await readImportSnapshots(chosen);
  const known = app.board.getState().data?.boards ?? [];
  const byId = new Map(known.map((b) => [b.id, b.id]));
  const bySlug = new Map(known.map((b) => [b.slug, b.id]));
  let replaced = 0;
  let created = 0;
  const results: ImportResult[] = [];
  for (const snapshot of snapshots) {
    const match = (snapshot.board.slug ? bySlug.get(snapshot.board.slug) : undefined) ?? (snapshot.board.id ? byId.get(snapshot.board.id) : undefined);
    if (match) {
      results.push(await app.client.boards.import({ board_id: match, replace_existing: true, snapshot }));
      replaced += 1;
      continue;
    }
    const current = app.board.getState().boardId;
    const result = await app.client.boards.import({ ...(current ? { board_id: current } : {}), create_new: true, snapshot });
    created += 1;
    results.push(result);
    if (result.imported_board_id) byId.set(result.imported_board_id, result.imported_board_id);
    if (result.imported_board_slug && result.imported_board_id) bySlug.set(result.imported_board_slug, result.imported_board_id);
  }
  await app.load();
  toast.success(`Imported ${snapshots.length} board${snapshots.length === 1 ? "" : "s"} (${replaced} replaced, ${created} created)${importNotes(results)}`);
  app.closePopover("board-menu");
  await app.navigate({ view: "board" }, { replace: true });
}
