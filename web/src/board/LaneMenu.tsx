// A lane's menu, opened from the small button in its header: add a lane to
// either side, choose where new cards land, move the lane, delete it. An item
// whose rule refuses it stays in the menu with its reason under it, so nobody
// has to guess why; it stays reachable by the arrows so a screen reader says it.
// Enter opens the menu from its button, the arrows and Home and End move
// through it, Escape closes it and puts focus back on the button, and a click
// whose press began outside closes it.

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { createPortal } from "react-dom";
import { useOutsideClick } from "../ui/outside.ts";

export interface LaneMenuItem {
  id: string;
  label: string;
  /** Why the item can't be used now; the item shows it and does nothing. */
  reason?: string | null;
  checked?: boolean;
  danger?: boolean;
  run: () => void;
}

const MARGIN = 8;
const GAP = 6;

/** Under the button, its right edge on the menu's, kept inside the screen. */
function place(button: DOMRect, width: number, height: number, vw: number, vh: number): { left: number; top: number } {
  const left = Math.min(Math.max(MARGIN, button.right - width), Math.max(MARGIN, vw - width - MARGIN));
  const below = button.bottom + GAP;
  const top = below + height + MARGIN <= vh ? below : Math.max(MARGIN, button.top - GAP - height);
  return { left, top };
}

export function LaneMenu({ button, label, items, onClose }: { button: RefObject<HTMLButtonElement | null>; label: string; items: LaneMenuItem[]; onClose: (restoreFocus: boolean) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);

  useOutsideClick((target) => Boolean(target && (root.current?.contains(target) || button.current?.contains(target))), () => onClose(false));

  useLayoutEffect(() => {
    const el = root.current;
    const anchor = button.current;
    if (!el || !anchor) return;
    const box = el.getBoundingClientRect();
    setAt(place(anchor.getBoundingClientRect(), box.width, box.height, innerWidth, innerHeight));
  }, [button]);

  useEffect(() => {
    if (at) root.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, [at]);

  // The menu is fixed to the screen, so anything that moves the button closes it.
  const closeNow = useEffectEvent(() => onClose(false));
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    document.addEventListener("scroll", (event) => {
      if (!(event.target instanceof Node && root.current?.contains(event.target))) closeNow();
    }, { signal, capture: true, passive: true });
    addEventListener("resize", () => closeNow(), { signal });
    return () => controller.abort();
  }, []);

  const keyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const buttons = [...(root.current?.querySelectorAll<HTMLButtonElement>("button.lane-menu-item") ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = index === -1 ? 0 : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus({ preventScroll: true });
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      buttons[event.key === "Home" ? 0 : buttons.length - 1]?.focus({ preventScroll: true });
    } else if (event.key === "Tab") {
      onClose(false);
    }
  };

  return createPortal(
    <div
      ref={root}
      className="lane-menu"
      role="menu"
      aria-label={label}
      style={at ? { left: `${at.left}px`, top: `${at.top}px` } : { visibility: "hidden" }}
      onKeyDown={keyDown}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          data-variant="plain"
          className={`lane-menu-item${item.danger ? " is-danger" : ""}${item.reason ? " is-refused" : ""}`}
          role={item.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
          aria-checked={item.checked}
          aria-disabled={item.reason ? true : undefined}
          aria-describedby={item.reason ? `lane-menu-${item.id}-why` : undefined}
          data-lane-menu-item={item.id}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (item.reason) return;
            onClose(true);
            item.run();
          }}
        >
          <span className="lane-menu-check" aria-hidden="true">
            {item.checked ? "✓" : ""}
          </span>
          <span className="lane-menu-text">
            <span className="lane-menu-label">{item.label}</span>
            {item.reason ? (
              <span id={`lane-menu-${item.id}-why`} className="lane-menu-reason">
                {item.reason}
              </span>
            ) : null}
          </span>
        </button>
      ))}
    </div>,
    document.body
  );
}
