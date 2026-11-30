// Quick menu: the motion and focus that follow a change. A change is noted
// just before it's made (`render`): the rows' places, measured for FLIP
// (./flip.ts), and where focus should be after it. Once React has drawn it,
// the layout effect puts focus there and plays the motion. Opening plays the
// card's entrance and focuses its first control instead. Reduced motion
// (data-motion over the OS, through @starlove/ui/prefs) stops the motion,
// never the focus.

import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { reducedMotion } from "@starlove/ui/prefs";
import { findFk, firstFocusable, isDisabled, keepInView } from "./dom.ts";
import { DURATIONS, EASE, measure, play } from "./flip.ts";
import type { Exit, Measured } from "./flip.ts";

/** What to do once React has drawn a change: focus, and the motion measured before it. */
interface Job {
  before: Map<string, Measured> | null;
  exits: Record<string, Exit>;
  focus: string | null;
  fallback: string | null;
  kept: string | null;
  opening: boolean;
  resetPanel: boolean;
}

export interface RenderOptions {
  /** False for a change nobody should see move (a resize). */
  animate?: boolean;
  /** The data-fk to focus after the change. */
  focus?: string | null;
  /** Focused when `focus` isn't in the page after it. */
  fallback?: string | null;
  /** Rows leaving by a gesture, keyed by data-k: they leave from where the gesture left them. */
  exits?: Record<string, Exit>;
  /** Scroll the phone panel back to its top (another tab). */
  resetPanel?: boolean;
}

export interface Motion {
  /** Call before a change: measures for FLIP and notes where focus should be after it. */
  render: (options?: RenderOptions) => void;
  /** The next draw is the card opening. */
  opening: () => void;
}

interface MotionOptions {
  cardRef: RefObject<HTMLDivElement | null>;
  backdropRef: RefObject<HTMLDivElement | null>;
  ghostsRef: RefObject<HTMLDivElement | null>;
  open: boolean;
  /** The card is drawn (not hidden). */
  shown: boolean;
  announce: (words: string) => void;
}

export function useMotion({ cardRef, backdropRef, ghostsRef, open, shown, announce }: MotionOptions): Motion {
  const job = useRef<Job | null>(null);

  const render = (options?: RenderOptions): void => {
    const o = options ?? {};
    const card = cardRef.current;
    const motion = (o.animate ?? true) && open && shown && card !== null && !card.hidden && !reducedMotion();
    const active = document.activeElement;
    const kept = active && card?.contains(active) ? active.getAttribute("data-fk") : null;
    const prev = job.current;
    job.current = {
      before: prev?.before ?? (motion ? measure(card) : null),
      exits: { ...prev?.exits, ...o.exits },
      focus: o.focus ?? prev?.focus ?? null,
      fallback: o.fallback ?? prev?.fallback ?? null,
      kept: prev ? prev.kept : kept,
      opening: prev?.opening ?? false,
      resetPanel: (o.resetPanel ?? false) || (prev?.resetPanel ?? false)
    };
  };

  const opening = (): void => {
    // A fresh start: whatever the visit before left noted is dropped.
    job.current = { before: null, exits: {}, focus: null, fallback: null, kept: null, opening: true, resetPanel: false };
  };

  useLayoutEffect(() => {
    const work = job.current;
    const card = cardRef.current;
    if (!work || !card) return;
    job.current = null;
    if (work.opening) {
      for (const box of card.querySelectorAll(".qm-col, .qm-panel, .qm-scroll")) box.scrollTop = 0;
      if (!reducedMotion()) {
        card.animate([{ opacity: 0, transform: "translateY(-6px) scale(0.97)" }, { opacity: 1, transform: "none" }], { duration: DURATIONS.open, easing: EASE });
        [...card.querySelectorAll(".qm-main [data-k]")].slice(0, 14).forEach((el, i) => {
          el.animate([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: DURATIONS.item, delay: 40 + Math.min(i * 18, 140), easing: EASE, fill: "backwards" });
        });
        const backdrop = backdropRef.current;
        if (backdrop && !backdrop.hidden) backdrop.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATIONS.item, easing: "ease-out" });
      }
      firstFocusable(card)?.focus({ preventScroll: true });
      announce("Quick menu open");
      return;
    }
    const target = work.focus ?? work.kept;
    if (target && open) {
      let el = findFk(card, target);
      if (el && isDisabled(el)) el = null;
      // An arrow that became disabled hands focus to its row's next arrow, never to the row's
      // pencil: a second Enter would open the links editor where the person meant to move again.
      if (!el && work.kept && /^m[udlr]-/.test(work.kept)) el = card.querySelector<HTMLElement>(`.qm-edit-item[data-sec="${CSS.escape(work.kept.slice(3))}"] [data-act^="move-"]:not([disabled])`);
      if (!el && work.fallback) el = findFk(card, work.fallback);
      if (!el && work.kept && work.kept === target) el = firstFocusable(card);
      if (el && el !== document.activeElement) el.focus({ preventScroll: true });
      if (el && work.focus) keepInView(el);
    }
    if (work.resetPanel) {
      const panel = card.querySelector(".qm-panel");
      if (panel) panel.scrollTop = 0;
    }
    if (work.before) play(work.before, card, { exits: work.exits, ghosts: ghostsRef.current });
  });

  return { render, opening };
}
