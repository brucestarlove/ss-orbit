// Quick menu: a visit, from open to close. Opening reads boards and sessions
// (waiting a moment the first time, so the card opens full), shows the card,
// then reads again every 30 seconds while it stays open. Closing stops the
// reads and fades the card out. Also where the card sits: the layout for the
// window's width, and its top just under the control that opened it.

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { reducedMotion } from "@starlove/ui/prefs";
import { pruneDismissed } from "./config.ts";
import type { ConfigStorage } from "./config.ts";
import { DURATIONS } from "./flip.ts";
import { FIRST_LOAD_WAIT_MS, REFRESH_MS, currentLayout } from "./model.ts";
import type { Layout, MenuBoard, MenuSession, QuickMenuAdapter } from "./model.ts";
import type { MenuState, Update } from "./state.ts";
import type { Motion } from "./useMotion.ts";

export interface Placement {
  layout: Layout;
  /** The card's top in px, under the opener; null until it first opens. */
  top: number | null;
}

interface VisitOptions {
  adapter: QuickMenuAdapter;
  open: boolean;
  onClose: () => void;
  opener: () => HTMLElement | null;
  storage: ConfigStorage;
  loaded: boolean;
  update: Update;
  motion: Motion;
  setShown: Dispatch<SetStateAction<boolean>>;
  cardRef: RefObject<HTMLDivElement | null>;
  backdropRef: RefObject<HTMLDivElement | null>;
  ghostsRef: RefObject<HTMLDivElement | null>;
  /** Ends a section drag in progress, before the card fades. */
  cancelDrag: () => void;
}

export interface Visit {
  place: Placement;
  /** Lays the card out again for the window as it is now. */
  relayout: () => void;
  /** Asks the app to close the menu; focus goes back to the opener unless told otherwise. */
  close: (options?: { returnFocus?: boolean }) => void;
}

export function useVisit({ adapter, open, onClose, opener, storage, loaded, update, motion, setShown, cardRef, backdropRef, ghostsRef, cancelDrag }: VisitOptions): Visit {
  const [place, setPlace] = useState<Placement>(() => ({ layout: currentLayout(), top: null }));
  /** Bumped by each open and close, so a close's fade that a reopen overtook doesn't hide the card. */
  const closeToken = useRef(0);

  const close = (options?: { returnFocus?: boolean }): void => {
    if (!open) return;
    onClose();
    if (options?.returnFocus ?? true) opener()?.focus({ preventScroll: true });
  };

  const openerTop = (): number | null => {
    const r = opener()?.getBoundingClientRect();
    return r ? Math.round(r.bottom + 6) : null;
  };
  const relayout = (): void => setPlace({ layout: currentLayout(), top: openerTop() });

  const listAll = useEffectEvent(() => Promise.allSettled([adapter.listBoards(), adapter.listSessions()]));
  const isLoaded = useEffectEvent(() => loaded);

  const applyRefresh = useEffectEvent((boards: PromiseSettledResult<MenuBoard[]>, sessions: PromiseSettledResult<MenuSession[]>) => {
    const patch: Partial<MenuState> = { loaded: true, now: Date.now() };
    if (boards.status === "fulfilled") patch.boards = boards.value;
    if (sessions.status === "fulfilled") {
      patch.sessions = sessions.value;
      patch.sessionsFailed = false;
      patch.dismissed = pruneDismissed(storage, sessions.value);
    } else {
      patch.sessionsFailed = true;
    }
    if (open) motion.render();
    update(patch);
  });

  const showCard = useEffectEvent(() => {
    const card = cardRef.current;
    const backdrop = backdropRef.current;
    for (const a of [...(card?.getAnimations() ?? []), ...(backdrop?.getAnimations() ?? [])]) a.cancel();
    // A fresh start: Edit and Undo end with the visit before.
    motion.opening();
    relayout();
    update({ editing: false, toast: null, now: Date.now() });
    setShown(true);
  });

  const hideCard = useEffectEvent(() => {
    cancelDrag();
    const card = cardRef.current;
    const backdrop = backdropRef.current;
    const token = ++closeToken.current;
    const finish = (): void => {
      if (token !== closeToken.current) return;
      closeToken.current += 1;
      for (const a of [...(card?.getAnimations() ?? []), ...(backdrop?.getAnimations() ?? [])]) a.cancel();
      ghostsRef.current?.replaceChildren();
      setShown(false);
    };
    if (reducedMotion() || !card || card.hidden) {
      finish();
      return;
    }
    const fade = card.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-4px) scale(0.98)" }], { duration: DURATIONS.close, easing: "ease-in", fill: "forwards" });
    if (backdrop && !backdrop.hidden) backdrop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DURATIONS.close, fill: "forwards" });
    fade.onfinish = finish;
    // WebKit can deliver finish late: a timer as well.
    setTimeout(finish, DURATIONS.close + 30);
  });

  useEffect(() => {
    if (!open) return;
    closeToken.current += 1;
    const visit = new AbortController();
    let timer: ReturnType<typeof setInterval> | undefined;
    const refresh = async (): Promise<void> => {
      const [boards, sessions] = await listAll();
      applyRefresh(boards, sessions);
    };
    void (async () => {
      const loading = refresh();
      if (!isLoaded()) await Promise.race([loading, new Promise((done) => setTimeout(done, FIRST_LOAD_WAIT_MS))]);
      if (visit.signal.aborted) return;
      showCard();
      timer = setInterval(() => void refresh(), REFRESH_MS);
    })();
    return () => {
      visit.abort();
      clearInterval(timer);
      hideCard();
    };
  }, [open]);

  return { place, relayout, close };
}
