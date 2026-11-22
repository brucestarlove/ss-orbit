/**
 * The quick menu, in columns.
 *
 * Three columns on a wide screen (two between 640 and 999 px), one on a phone
 * with a tab per column, the sheet dropping from the top. Sections: Sessions
 * (agents waiting for you, working now, finished), Pinned, Recent and the
 * Nebula row; Edit arranges them; a session can be dismissed with Undo.
 *
 * It knows no app: the app passes an adapter for its data and navigation
 * (./model.ts), says whether it is open, and hears when it asks to close. It
 * moves into ss-ui when Nebula takes it.
 *
 * This file is the frame and where the parts meet: the state (./state.ts),
 * a visit from open to close (./useVisit.ts), what the controls do
 * (./useMenuActions.ts), motion and focus after each change (./useMotion.ts),
 * the gestures (./useSwipeDismiss.ts, ./useSectionDrag.ts) and the page
 * around it (./usePageListeners.ts). The rows, sections and layouts
 * (./Sessions.tsx, ./Boards.tsx, ./Sections.tsx, ./EditLayout.tsx) read it all
 * through ./menu-context.ts.
 *
 * Every name and text is rendered as text: agent names and an agent's
 * question are text someone else wrote. Rows are keyed, so focus and scroll
 * survive a refresh; when a row changes parent (pinned, regrouped, moved to
 * another column), focus follows it by its data-fk.
 */

import { useRef, useState } from "react";
import type { ConfigStorage } from "./config.ts";
import { EditLayout } from "./EditLayout.tsx";
import { Icon } from "./icons.tsx";
import { MenuContext } from "./menu-context.ts";
import { NewCard } from "./NewCard.tsx";
import type { Menu } from "./menu-context.ts";
import type { QuickMenuAdapter } from "./model.ts";
import { QM, cssVars } from "./parts.tsx";
import { ColumnsLayout, TabsLayout } from "./Sections.tsx";
import { defaultStorage, initialState, viewOf } from "./state.ts";
import type { MenuState, Update } from "./state.ts";
import { useAnnounce } from "./useAnnounce.ts";
import { useMenuActions } from "./useMenuActions.ts";
import { useMotion } from "./useMotion.ts";
import { usePageListeners } from "./usePageListeners.ts";
import { useSectionDrag } from "./useSectionDrag.ts";
import { useSwipeDismiss } from "./useSwipeDismiss.ts";
import { useVisit } from "./useVisit.ts";

export interface QuickMenuCardProps {
  adapter: QuickMenuAdapter;
  /** The app keeps whether it's open. */
  open: boolean;
  /** Asks the app to close it. */
  onClose: () => void;
  /** The control that opens it: focus goes back there, and a press on it isn't a press outside. */
  opener: () => HTMLElement | null;
  /** The dialog's id, which the opener's aria-controls names. */
  cardId?: string;
  storage?: ConfigStorage;
}

export function QuickMenuCard({ adapter, open, onClose, opener, ...rest }: QuickMenuCardProps) {
  const cardId = rest.cardId ?? "quickMenuCard";
  const storage = rest.storage === undefined ? defaultStorage() : rest.storage;
  const here = { app: adapter.app || "orbit", place: adapter.place || "this-computer" };
  const [s, setS] = useState<MenuState>(() => initialState(storage));
  /** The card is drawn: from the end of the first load's wait until the close's fade ends. */
  const [shown, setShown] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const ghostsRef = useRef<HTMLDivElement>(null);

  const update: Update = (patch) => {
    setS((prev) => ({ ...prev, ...(typeof patch === "function" ? patch(prev) : patch) }));
  };

  const { liveRef, announce } = useAnnounce();
  const motion = useMotion({ cardRef, backdropRef, ghostsRef, open, shown, announce });
  const drag = useSectionDrag(cardRef, s.editing);
  const visit = useVisit({ adapter, open, onClose, opener, storage, loaded: s.loaded, update, motion, setShown, cardRef, backdropRef, ghostsRef, cancelDrag: () => void drag.cancel() });
  const view = viewOf(s, visit.place.layout, here);
  const actions = useMenuActions({ s, view, update, storage, here, adapter, open, motion, announce, cardRef, close: visit.close });
  const swipe = useSwipeDismiss(actions.dismiss);
  usePageListeners({
    open,
    cardRef,
    opener,
    close: visit.close,
    drag,
    onDrop: actions.dropSection,
    onResize: () => {
      motion.render({ animate: false });
      visit.relayout();
    }
  });

  const menu: Menu = { s, view, adapter, open, cardId, actions, swipe, drag, close: visit.close };
  const board = view.boardById(adapter.currentBoardId);
  const top = visit.place.top === null ? undefined : cssVars({ "--qm-top": `${visit.place.top}px` });

  return (
    <MenuContext value={menu}>
      {/* A click listener of its own, so WebKit on touch screens sends the tap's click (it skips elements nothing listens to); the press outside decides. */}
      <div ref={backdropRef} className="qm-backdrop" hidden={!shown || visit.place.layout !== "phone"} style={top} onClick={() => undefined} />
      <div
        ref={cardRef}
        id={cardId}
        className={s.editing ? "qm-card is-editing" : "qm-card"}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${cardId}-title`}
        hidden={!shown}
        data-mode={view.mode}
        data-focus-field={adapter.capture?.focusField ? "" : undefined}
        style={top}
        onClickCapture={swipe.clickCapture}
      >
        <div className="qm-head">
          <div className="qm-here">
            <span className="qm-planet qm-planet--sm" aria-hidden="true" hidden={!board} style={cssVars({ "--c": board?.colour || "transparent" })} />
            <div className="qm-here-text">
              <h2 className="qm-eyebrow" id={`${cardId}-title`}>
                Quick menu
              </h2>
              <p className="qm-here-name">
                <span className="qm-here-board">{board?.name || "No board open"}</span> <span className="qm-here-place">{adapter.placeLabel}</span>
              </p>
            </div>
          </div>
          <div className="qm-head-actions">
            <button {...QM} className="qm-text-btn" data-act="edit" data-fk="edit" aria-pressed={s.editing} onClick={actions.toggleEdit}>
              {s.editing ? "Done" : "Edit"}
            </button>
            <button {...QM} className="qm-icon-btn qm-close" data-act="close" data-fk="close" aria-label="Close quick menu" onClick={() => visit.close()}>
              <Icon name="x" />
            </button>
          </div>
        </div>
        {adapter.capture ? <NewCard capture={adapter.capture} /> : null}
        <div className="qm-main">{s.editing ? <EditLayout /> : view.mode === "phone" ? <TabsLayout /> : <ColumnsLayout />}</div>
        <div className="qm-toast-slot">
          {s.toast && (
            <div key="toast" data-k="toast" className="qm-toast">
              <span className="qm-toast-text">{s.toast.text}</span>
              {s.toast.card ? (
                <button {...QM} className="qm-link-btn" data-act="open-card" data-fk="open-card" onClick={() => actions.openCaptured(s.toast?.card)}>
                  Open
                </button>
              ) : s.toast.undo ? (
                <button {...QM} className="qm-link-btn" data-act="undo" data-fk="undo" onClick={actions.undo}>
                  Undo
                </button>
              ) : null}
            </div>
          )}
        </div>
        <div ref={ghostsRef} className="qm-ghosts" aria-hidden="true" data-flip-ghosts="" />
      </div>
      <p ref={liveRef} className="qm-sr" aria-live="polite" />
    </MenuContext>
  );
}
