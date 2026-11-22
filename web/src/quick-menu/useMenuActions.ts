// Quick menu: what its controls do. Each action notes the change for motion
// and focus first (`motion.render`), then makes it, then says it in the live
// region. Pins and the arrangement are saved to the shared config; a
// dismissal is saved in this browser and can be undone for five seconds.

import { useEffect, useEffectEvent, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, RefObject } from "react";
import { dropSection as dropped, moveSection as moved, setVisible } from "./arrange.ts";
import type { Direction } from "./arrange.ts";
import { clearDismissed, dismissSession, readConfig, sectionsOf, togglePin, undismissSession, updateConfig, withSections } from "./config.ts";
import type { ConfigDoc, ConfigStorage, Section, SectionId } from "./config.ts";
import type { DropTarget } from "./dom.ts";
import { firstFocusable } from "./dom.ts";
import type { Exit } from "./flip.ts";
import { TITLES, UNDO_MS, agentName } from "./model.ts";
import type { CapturedCard, MenuBoard, MenuSession, QuickMenuAdapter } from "./model.ts";
import type { Here, MenuState, MenuView, Update } from "./state.ts";
import type { Motion } from "./useMotion.ts";

export interface MenuActions {
  dismiss: (id: string, exit?: Exit) => void;
  undo: () => void;
  /** Shows every dismissed session again. */
  restore: () => void;
  pin: (board: MenuBoard) => void;
  toggleEdit: () => void;
  selectTab: (i: number) => void;
  onTabKey: (e: ReactKeyboardEvent<HTMLButtonElement>, i: number) => void;
  moveSection: (id: SectionId, dir: Direction) => void;
  toggleVisible: (id: SectionId) => void;
  dropSection: (id: SectionId, target: DropTarget) => void;
  openBoard: (e: ReactMouseEvent<HTMLAnchorElement>, board: MenuBoard) => void;
  openSession: (e: ReactMouseEvent<HTMLAnchorElement>, session: MenuSession) => void;
  /** Says a card was added (with a way to open it), or, with no card, says a refusal in the same place. */
  said: (text: string, card?: CapturedCard) => void;
  openCaptured: (card: CapturedCard | undefined) => void;
}

interface ActionOptions {
  s: MenuState;
  view: MenuView;
  update: Update;
  storage: ConfigStorage;
  here: Here;
  adapter: QuickMenuAdapter;
  open: boolean;
  motion: Motion;
  announce: (words: string) => void;
  cardRef: RefObject<HTMLDivElement | null>;
  close: (options?: { returnFocus?: boolean }) => void;
}

/** A plain left click: anything else (a new tab, a new window) follows the link's href. */
const plainClick = (e: ReactMouseEvent): boolean => !(e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);

export function useMenuActions({ s, view, update, storage, here, adapter, open, motion, announce, cardRef, close }: ActionOptions): MenuActions {
  const { render } = motion;
  /** Numbers each Undo toast, so an old one's timer can't take a newer one away. */
  const toastSeq = useRef(0);

  /** The config after `change`: saved where it can be, else kept for this page only. */
  function saved(change: (doc: ConfigDoc) => ConfigDoc): { doc: ConfigDoc; writable: boolean } {
    if (!s.writable) return { doc: change(s.doc), writable: false };
    const result = updateConfig(storage, change);
    if (result.ok) return { doc: result.doc, writable: true };
    return { doc: change(s.doc), writable: readConfig(storage).writable };
  }

  // Undo goes after five seconds.
  const toastId = s.toast?.id ?? 0;
  const expireToast = useEffectEvent((id: number) => {
    if (s.toast?.id !== id) return;
    if (open) render();
    update((prev) => (prev.toast?.id === id ? { toast: null } : {}));
  });
  useEffect(() => {
    if (!toastId) return;
    const timer = setTimeout(() => expireToast(toastId), UNDO_MS);
    return () => clearTimeout(timer);
  }, [toastId]);

  function dismiss(id: string, exit?: Exit): void {
    const session = s.sessions.find((x) => x.id === id);
    if (!session) return;
    const rows = [...(cardRef.current?.querySelectorAll<HTMLElement>(".qm-main .qm-ses") ?? [])];
    const i = rows.findIndex((r) => r.dataset.ses === id);
    const next = rows[i + 1] ?? rows[i - 1];
    const dismissed = dismissSession(storage, session);
    toastSeq.current += 1;
    const leaving = `ses-${id}`;
    render({ exits: { [leaving]: exit ?? {} }, focus: next?.dataset.ses ? `ses-x-${next.dataset.ses}` : "undo", fallback: "undo" });
    update({ dismissed, toast: { id: toastSeq.current, text: `Dismissed ${agentName(session)} on ${session.board.name}.`, undo: id } });
    announce("Dismissed. Undo is available.");
  }

  function undo(): void {
    const back = s.toast?.undo;
    if (!back) return;
    const dismissed = undismissSession(storage, back);
    render({ focus: `ses-x-${back}` });
    update({ dismissed, toast: null });
    announce("Restored");
  }

  function restore(): void {
    const card = cardRef.current;
    const focus = (card ? firstFocusable(card)?.getAttribute("data-fk") : null) || "edit";
    const dismissed = clearDismissed(storage);
    render({ focus, fallback: "edit" });
    update({ dismissed, toast: null });
    announce("Dismissed sessions shown again");
  }

  function pin(board: MenuBoard): void {
    const pinning = !view.isPinned(board);
    const next = saved((doc) => togglePin(doc, { ...here, board: board.slug }));
    render({ focus: `pin-${board.id}` });
    update(next);
    announce(`${board.name} ${pinning ? "pinned" : "unpinned"}`);
  }

  function toggleEdit(): void {
    const editing = !s.editing;
    render({ focus: "edit" });
    update({ editing, tab: view.tab });
    announce(editing ? "Editing sections" : "Done editing");
  }

  function selectTab(i: number): void {
    render({ focus: `tab-${i}`, resetPanel: true });
    update({ tab: i });
  }

  function onTabKey(e: ReactKeyboardEvent<HTMLButtonElement>, i: number): void {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
    const n = view.columns.length;
    const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + n) % n;
    e.preventDefault();
    selectTab(next);
  }

  function arrange(change: (list: Section[]) => Section[], words: string, focus: string | null): void {
    const next = saved((doc) => withSections(doc, change(sectionsOf(doc))));
    render({ focus });
    update(next);
    announce(words);
  }

  const moveSection = (id: SectionId, dir: Direction): void => arrange((list) => moved(list, id, dir), `${TITLES[id]} moved`, null);

  function toggleVisible(id: SectionId): void {
    const visible = !view.sections.find((x) => x.id === id)?.visible;
    arrange((list) => setVisible(list, id, visible), `${TITLES[id]} ${visible ? "shown" : "hidden"}`, null);
  }

  const dropSection = (id: SectionId, target: DropTarget): void => arrange((list) => dropped(list, id, target), `${TITLES[id]} moved`, `mu-${id}`);

  function openBoard(e: ReactMouseEvent<HTMLAnchorElement>, board: MenuBoard): void {
    if (!plainClick(e)) return;
    e.preventDefault();
    close({ returnFocus: false });
    adapter.openBoard(board);
  }

  function openSession(e: ReactMouseEvent<HTMLAnchorElement>, session: MenuSession): void {
    if (!plainClick(e)) return;
    e.preventDefault();
    close({ returnFocus: false });
    adapter.openSession(session);
  }

  function said(text: string, card?: CapturedCard): void {
    toastSeq.current += 1;
    render();
    update({ toast: card ? { id: toastSeq.current, text, undo: "", card } : { id: toastSeq.current, text, undo: "" } });
    announce(text);
  }

  function openCaptured(card: CapturedCard | undefined): void {
    if (!card) return;
    close({ returnFocus: false });
    adapter.capture?.open(card);
  }

  return { dismiss, undo, restore, pin, toggleEdit, selectTab, onTabKey, moveSection, toggleVisible, dropSection, openBoard, openSession, said, openCaptured };
}
