// The board menu (the board chip in the topbar): every board to switch to,
// New (a board's name and slug), and Export (every board as one ZIP, and
// Import from such a ZIP or one snapshot). It keeps inside the screen on a
// phone, and a click whose press began outside closes it.

import { lazy, Suspense, useLayoutEffect, useRef } from "react";
import type { SyntheticEvent } from "react";
import { features } from "../config.ts";
import { useBoard, useCurrentBoard, useOrbit, useUi } from "../orbit/context.tsx";
import type { BoardMenuPane } from "../orbit/stores.ts";
import { fitToViewport, useOutsideClick } from "../ui/outside.ts";
import { toast } from "../ui/toast.ts";

// Export and Import (the ZIP code) load when that pane first opens.
const ExportPane = lazy(() => import("./BoardExportPane.tsx").then((m) => ({ default: m.ExportPane })));

function BoardIcon() {
  return (
    <svg className="topbar-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="4" y="2" width="6" height="20" rx="0.75" stroke="currentColor" strokeWidth="2" />
      <rect x="14" y="2" width="6" height="20" rx="0.75" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export function BoardMenu() {
  const app = useOrbit();
  const board = useCurrentBoard();
  const open = useUi((s) => s.popover === "board-menu");
  const pane = useUi((s) => s.boardMenuPane);
  const root = useRef<HTMLDivElement>(null);
  const flyout = useRef<HTMLDivElement>(null);
  useOutsideClick((target) => Boolean(target && root.current?.contains(target)), () => app.closePopover("board-menu"), open);

  useLayoutEffect(() => {
    if (!open) return;
    const fit = (): void => fitToViewport(flyout.current);
    fit();
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, [open, pane]);

  return (
    <div className="topbar-menu" ref={root}>
      <button
        type="button"
        id="boardMenuBtn"
        className="topbar-chip topbar-ctl-shrink"
        data-variant="board-chip"
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls="boardFlyout"
        aria-label={board?.name ?? "Board"}
        title={board ? `${board.name} (slug: ${board.slug})` : "Choose board"}
        onClick={(event) => {
          event.stopPropagation();
          if (open) app.closePopover("board-menu");
          else app.openBoardMenu("list");
        }}
      >
        <BoardIcon />
        <span className="topbar-chip-label">{board?.name ?? "Board"}</span>
      </button>
      <div ref={flyout} id="boardFlyout" className="menu-flyout menu-flyout--align-end" hidden={!open} role="menu">
        {open ? <BoardMenuBody pane={pane} /> : null}
      </div>
    </div>
  );
}

function BoardMenuBody({ pane }: { pane: BoardMenuPane }) {
  const app = useOrbit();
  const setPane = (next: BoardMenuPane): void => app.ui.setState({ boardMenuPane: next });
  const listing = pane !== "list";
  return (
    <>
      <div className="menu-flyout-head menu-flyout-head--actions">
        <span>Board</span>
        <span className="menu-flyout-actions">
          <button type="button" data-variant="ghost" data-board-view={listing ? "list" : "new"} onClick={(event) => {
            event.stopPropagation();
            setPane(listing ? "list" : "new");
          }}>
            {listing ? "List" : "New"}
          </button>
          <button type="button" data-variant="ghost" data-board-view="export" onClick={(event) => {
            event.stopPropagation();
            setPane("export");
          }}>
            Export
          </button>
        </span>
      </div>
      {pane === "list" ? <BoardList /> : null}
      {pane === "new" ? <NewBoardForm /> : null}
      {pane === "export" ? (
        <Suspense fallback={null}>
          <ExportPane />
        </Suspense>
      ) : null}
    </>
  );
}

function BoardList() {
  const app = useOrbit();
  const boards = useBoard((s) => s.data?.boards ?? []);
  const current = useBoard((s) => s.boardId);
  return (
    <div className="menu-flyout-list">
      {boards.length ? (
        boards.map((b) => (
          <button key={b.id} type="button" className={`menu-flyout-item ${b.id === current ? "is-current" : ""}`} data-variant="menu-item" data-pick-board={b.id} role="menuitem" onClick={(event) => {
            event.stopPropagation();
            app.closePopover("board-menu");
            if (b.id === current) return;
            app.closePopover("create");
            void app.navigate({ boardId: b.id, view: "board" });
          }}>
            <span className="menu-flyout-item-title">{b.name}</span>
            <span className="menu-flyout-item-meta">{b.slug}</span>
          </button>
        ))
      ) : (
        <p className="menu-flyout-hint menu-flyout-hint--empty">No boards yet. Create or import one to begin.</p>
      )}
    </div>
  );
}

function NewBoardForm() {
  const app = useOrbit();
  const submit = async (event: SyntheticEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = data.get("name");
    const slug = data.get("slug");
    const created = await app.call(() =>
      app.client.boards.create({
        name: typeof name === "string" ? name : "",
        ...(typeof slug === "string" && slug.trim() ? { slug: slug.trim() } : {}),
        // The browser edition has no agents, so its boards start without the agent lanes.
        ...(features.ai ? {} : { ai_enabled: false })
      })
    );
    app.closePopover("board-menu");
    // Land on the new board: its lanes are ready, and Settings is a click away.
    app.board.setState({ boardId: created.id, boardSlug: created.slug });
    await app.load();
    await app.navigate({ boardId: created.id, boardSlug: created.slug, view: "board" });
    toast.success("Board created");
  };
  return (
    <div className="menu-flyout-section">
      <h3 className="menu-flyout-heading">New Board</h3>
      <form id="createBoardForm" className="menu-flyout-form" onSubmit={(event) => void submit(event).catch(() => undefined)}>
        <input name="name" type="text" required placeholder="Board name" aria-label="Board name" autoComplete="off" ref={(el) => el?.focus()} />
        <input name="slug" type="text" placeholder="Slug (optional)" aria-label="Slug (optional)" autoComplete="off" />
        <button type="submit">Create board</button>
      </form>
    </div>
  );
}

