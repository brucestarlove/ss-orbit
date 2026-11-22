// A lane's header: its name (a click edits it in place), the new-card button,
// the lane menu's button and the card count. The whole header is the handle
// the lane is dragged by (useLaneDrag), so its name and buttons stay what
// they are and a press anywhere else on it starts the drag.

import { lazy, Suspense, useRef, useState } from "react";
import type { State } from "../../../src/core/model.ts";
import { useOrbit } from "../orbit/context.tsx";
import type { LaneMenuItem } from "./LaneMenu.tsx";
import { LaneNameField } from "./LaneNameField.tsx";
import { moveLane, makeDefaultLane, removeLane, renameLane } from "./lane-actions.ts";
import { clearLaneRename, useLaneRenameRequested } from "./lane-rename-request.ts";
import { deleteBlock, renameBlock } from "./lane-rules.ts";

// The menu opens on a click, so its code loads then.
const LaneMenu = lazy(() => import("./LaneMenu.tsx").then((m) => ({ default: m.LaneMenu })));

const AI_READY_TITLE = "Cards with a goal and a “done when”, for an agent to take with orbit take";

export type Side = "before" | "after";

interface LaneHeaderProps {
  state: State;
  headingId: string;
  isAiReady: boolean;
  cardCount: number;
  /** Where this lane sits among the lanes shown, and how many there are. */
  index: number;
  total: number;
  aiEnabled: boolean;
  /** Opens a new lane's name beside this one. */
  onAddBeside: (laneId: string, side: Side) => void;
}

function MoreIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false" fill="currentColor">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  );
}

export function LaneHeader({ state, headingId, isAiReady, cardCount, index, total, aiEnabled, onAddBeside }: LaneHeaderProps) {
  const app = useOrbit();
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const requested = useLaneRenameRequested(state.id);
  const locked = renameBlock(state, aiEnabled);
  const renaming = !locked && (editing || requested);

  const stopEditing = (): void => {
    setEditing(false);
    clearLaneRename();
  };
  const closeMenu = (restoreFocus: boolean): void => {
    setMenuOpen(false);
    if (restoreFocus) menuButton.current?.focus({ preventScroll: true });
  };
  const quiet = (work: Promise<void>): void => {
    work.catch(() => undefined);
  };

  const items: LaneMenuItem[] = [
    { id: "add-left", label: "Add lane to the left", run: () => onAddBeside(state.id, "before") },
    { id: "add-right", label: "Add lane to the right", run: () => onAddBeside(state.id, "after") },
    {
      id: "default",
      label: "Make default",
      checked: state.is_default === 1,
      reason: state.is_default ? "New cards land here" : null,
      run: () => quiet(makeDefaultLane(app, state))
    },
    { id: "move-left", label: "Move left", reason: index === 0 ? "It is the first lane" : null, run: () => quiet(moveLane(app, state.id, index - 1)) },
    { id: "move-right", label: "Move right", reason: index === total - 1 ? "It is the last lane" : null, run: () => quiet(moveLane(app, state.id, index + 2)) },
    { id: "delete", label: "Delete", danger: true, reason: deleteBlock(state, cardCount, total, aiEnabled), run: () => quiet(removeLane(app, state)) }
  ];

  return (
    <div className="column-head lane-head" data-lane-handle="">
      <h2 id={headingId} className="lane-title" title={isAiReady ? AI_READY_TITLE : undefined}>
        {isAiReady ? <span className="agent-dot" aria-hidden="true" /> : null}
        {renaming ? (
          <LaneNameField value={state.name} label={`Name of the ${state.name} lane`} onSave={(name) => renameLane(app, state, name)} onClose={stopEditing} />
        ) : locked ? (
          <span className="lane-name" title={locked}>
            {state.name}
          </span>
        ) : (
          <button type="button" data-variant="plain" className="lane-name-btn" data-lane-rename={state.id} title="Rename lane" onClick={() => setEditing(true)}>
            {state.name}
          </button>
        )}
      </h2>
      <div className="column-head-actions lane-actions">
        <button type="button" className="column-add-btn" data-variant="plus" data-add-to-state={state.id} title="New card" aria-label={`New card in ${state.name}`} onClick={(event) => {
          event.stopPropagation();
          app.openCreate(state.id);
        }}>
          +
        </button>
        <button
          ref={menuButton}
          type="button"
          data-variant="plain"
          className={`lane-menu-btn${menuOpen ? " is-open" : ""}`}
          data-lane-menu={state.id}
          title="Lane menu"
          aria-label={`Menu for the ${state.name} lane`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(event) => {
            event.stopPropagation();
            if (menuOpen) closeMenu(true);
            else setMenuOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && !menuOpen) {
              event.preventDefault();
              setMenuOpen(true);
            }
          }}
        >
          <MoreIcon />
        </button>
        <span className="count">{cardCount}</span>
      </div>
      {menuOpen ? (
        <Suspense fallback={null}>
          <LaneMenu button={menuButton} label={`${state.name} lane`} items={items} onClose={closeMenu} />
        </Suspense>
      ) : null}
    </div>
  );
}
