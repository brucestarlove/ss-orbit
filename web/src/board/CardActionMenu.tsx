// A card's menu (its context menu): Move to (its board's lanes, then Another
// board…, which opens the move dialog), Priority and Type, each a submenu
// whose items wear the pills the card shows, then Open, Copy link and Archive. Its
// rows are ss-ui's menu rows, the card's own choice marked with the ring. Submenus
// live in the page's body, beside the menu, so neither is the other's frame. Arrow keys move through it, Right and Left go in and out
// of a submenu, Escape goes back; a press outside, a scroll, a resize or
// leaving the window closes it.

import { Fragment, lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { canonicalTicketType, priorityLabel, typeLabel } from "../lib/format.ts";
import { useOrbit, useTicket, useUi, useVisibleStates } from "../orbit/context.tsx";
import type { OrbitApp } from "../orbit/app.ts";
import type { Ticket } from "../orbit/stores.ts";
import { copyCardLink } from "../card/copy-link.ts";
import { closeMoveDialog, openMoveDialog, useHasOtherBoard, useMoveDialogCard } from "../card/move-store.ts";
import { PriorityPill, TypeIcon } from "../ui/icons.tsx";
import { toast } from "../ui/toast.ts";
import { moveCard } from "./useCardDrag.ts";

// Loads when first opened: the board's first load doesn't carry it.
const MoveDialog = lazy(() => import("../card/MoveDialog.tsx").then((m) => ({ default: m.MoveDialog })));

const MARGIN = 8;
const GAP = 6;
const HOVER_CLOSE_MS = 180;

interface Item {
  id: string;
  label: string;
  /** What the item shows in place of its label: the pill the card wears for this choice. */
  pill?: ReactNode;
  run?: () => void;
  /** A choice (a lane, a priority, a type): true for the card's own, false for the others. */
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  /** A rule above the item: an action after a list of choices. */
  separated?: boolean;
  children?: Item[];
}

export function placeMenu(x: number, y: number, width: number, height: number, vw: number, vh: number): { left: number; top: number } {
  const maxLeft = Math.max(MARGIN, vw - width - MARGIN);
  const maxTop = Math.max(MARGIN, vh - height - MARGIN);
  const left = x + width + MARGIN > vw ? x - width : x;
  const top = y + height + MARGIN > vh ? y - height : y;
  return { left: Math.min(Math.max(MARGIN, left), maxLeft), top: Math.min(Math.max(MARGIN, top), maxTop) };
}

function placeSubmenu(trigger: DOMRect, width: number, height: number, vw: number, vh: number): { left: number; top: number; maxHeight: number } {
  const maxLeft = Math.max(MARGIN, vw - width - MARGIN);
  const right = trigger.right + GAP;
  const leftSide = trigger.left - width - GAP;
  const fitsRight = right + width + MARGIN <= vw;
  const fitsLeft = leftSide >= MARGIN;
  const left = fitsRight || !fitsLeft ? right : leftSide;
  const maxHeight = Math.max(0, vh - MARGIN * 2);
  const maxTop = Math.max(MARGIN, vh - Math.min(height, maxHeight) - MARGIN);
  return { left: Math.min(Math.max(MARGIN, left), maxLeft), top: Math.min(Math.max(MARGIN, trigger.top - GAP), maxTop), maxHeight };
}

async function archiveCard(app: OrbitApp, ticket: Ticket): Promise<void> {
  if (!confirm(`Archive "${ticket.title || "card"}"? You can restore it from Settings → Card Archive.`)) return;
  await app.call(() => app.client.tickets.archive(ticket.id, app.hint()));
  toast.removed(`Archived: ${ticket.title || "card"}`);
  await app.load();
}

function itemsFor(app: OrbitApp, ticket: Ticket, lanes: { id: string; name: string }[], otherBoard: boolean): Item[] {
  const patch = (body: { priority?: number; type?: string }): void => {
    app.call(() => app.client.tickets.update(ticket.id, body, app.hint())).then((t) => app.upsertTicket(t), () => undefined);
  };
  return [
    {
      id: "move",
      label: "Move to",
      children: [
        ...lanes.map((lane) => ({ id: `move:${lane.id}`, label: lane.name, checked: lane.id === ticket.state_id, disabled: lane.id === ticket.state_id, run: () => void moveCard(app, ticket.id, lane.id).catch(() => undefined) })),
        ...(otherBoard ? [{ id: "move:board", label: "Another board…", separated: true, run: () => openMoveDialog(app, ticket.id) }] : [])
      ]
    },
    { id: "priority", label: "Priority", children: [0, 1, 2, 3, 4].map((p) => ({ id: `priority:${p}`, label: priorityLabel(p), pill: <PriorityPill priority={p} />, checked: ticket.priority === p, disabled: ticket.priority === p, run: () => patch({ priority: p }) })) },
    { id: "type", label: "Type", children: (["epic", "feature", "task", "bug"] as const).map((t) => ({ id: `type:${t}`, label: typeLabel(t), pill: <TypePill type={t} />, checked: canonicalTicketType(ticket.type) === t, disabled: canonicalTicketType(ticket.type) === t, run: () => patch({ type: t }) })) },
    { id: "open", label: "Open", run: () => void app.openTicket(ticket.id) },
    { id: "copy-link", label: "Copy link", run: () => copyCardLink(ticket) },
    { id: "archive", label: "Archive", danger: true, run: () => void archiveCard(app, ticket).catch(() => undefined) }
  ];
}

/** A type's pill as the card shows it. */
function TypePill({ type }: { type: "epic" | "feature" | "task" | "bug" }) {
  return (
    <span className={`card-type-id type-pill-${type}`}>
      <TypeIcon type={type} />
      <span className="card-type-label">{typeLabel(type)}</span>
    </span>
  );
}

const enabledButtons = (list: Element | null): HTMLButtonElement[] =>
  list ? [...list.querySelectorAll<HTMLButtonElement>(":scope > .card-action-menu-item > .card-action-button")].filter((b) => !b.disabled) : [];

/** The id of the words every card's description points at: how its menu opens from the keyboard. */
export const CARD_MENU_KEYS_ID = "card-menu-keys";

export function CardActionMenu() {
  const menu = useUi((s) => s.cardMenu);
  const ticket = useTicket(menu?.ticketId ?? "");
  return (
    <>
      <span id={CARD_MENU_KEYS_ID} hidden>
        Shift+Enter opens the card menu
      </span>
      <MoveDialogHost />
      {menu && ticket ? <OpenMenu key={`${menu.ticketId}:${menu.x}:${menu.y}`} ticket={ticket} x={menu.x} y={menu.y} /> : null}
    </>
  );
}

/** The move dialog, while it is open for a card (from this menu or the open card). */
function MoveDialogHost() {
  const app = useOrbit();
  const ticketId = useMoveDialogCard(app);
  if (!ticketId) return null;
  return (
    <Suspense fallback={null}>
      <MoveDialog key={ticketId} ticketId={ticketId} onClosed={() => closeMoveDialog(app)} />
    </Suspense>
  );
}

function OpenMenu({ ticket, x, y }: { ticket: Ticket; x: number; y: number }) {
  const app = useOrbit();
  const lanes = useVisibleStates();
  const items = itemsFor(app, ticket, lanes, useHasOtherBoard());
  const root = useRef<HTMLDivElement>(null);
  const [openSub, setOpenSub] = useState<string | null>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const returnTo = useRef<Element | null>(document.activeElement);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);

  const close = (restore = false): void => {
    app.ui.setState({ cardMenu: null });
    if (restore && returnTo.current instanceof HTMLElement && returnTo.current.isConnected) returnTo.current.focus({ preventScroll: true });
  };
  const cancelClose = (): void => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    setPlace(placeMenu(x, y, box.width, box.height, innerWidth, innerHeight));
  }, [x, y]);
  useEffect(() => {
    if (place) enabledButtons(root.current?.querySelector(".card-action-menu-list") ?? null)[0]?.focus({ preventScroll: true });
  }, [place]);

  // Bound once while the menu is open; these read the latest close.
  const closeNow = useEffectEvent(() => close());
  const stopTimers = useEffectEvent(() => cancelClose());
  useEffect(() => {
    const inside = (target: EventTarget | null): boolean => target instanceof Node && Boolean(root.current?.contains(target) || subRef.current?.contains(target));
    const controller = new AbortController();
    const { signal } = controller;
    const frame = requestAnimationFrame(() => {
      document.addEventListener("pointerdown", (event) => {
        if (!inside(event.target)) closeNow();
      }, { signal, capture: true });
    });
    document.addEventListener("scroll", (event) => {
      if (!inside(event.target)) closeNow();
    }, { signal, capture: true, passive: true });
    addEventListener("resize", () => closeNow(), { signal, passive: true });
    addEventListener("blur", () => closeNow(), { signal });
    return () => {
      cancelAnimationFrame(frame);
      controller.abort();
      stopTimers();
    };
  }, []);

  const run = (item: Item): void => {
    if (item.disabled) return;
    if (item.children) {
      cancelClose();
      setOpenSub(item.id);
      requestAnimationFrame(() => enabledButtons(subRef.current?.querySelector(".card-action-menu-list") ?? null)[0]?.focus({ preventScroll: true }));
      return;
    }
    close();
    item.run?.();
  };

  const keyDown = (event: KeyboardEvent<HTMLElement>, inSub: boolean): void => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button.card-action-button") : null;
    if (!button) return;
    const list = button.closest(".card-action-menu-list");
    const id = button.dataset.menuId ?? "";
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (inSub) {
        setOpenSub(null);
        root.current?.querySelector<HTMLButtonElement>(`[data-menu-id="${openSub ?? ""}"]`)?.focus({ preventScroll: true });
      } else close(true);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const all = enabledButtons(list);
      const at = all.indexOf(button);
      const next = at === -1 ? 0 : (at + (event.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
      all[next]?.focus({ preventScroll: true });
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const all = enabledButtons(list);
      all[event.key === "Home" ? 0 : all.length - 1]?.focus({ preventScroll: true });
      return;
    }
    const item = items.find((i) => i.id === id);
    if (event.key === "ArrowRight" && item?.children) {
      event.preventDefault();
      run(item);
      return;
    }
    if (event.key === "ArrowLeft" && inSub) {
      event.preventDefault();
      setOpenSub(null);
      root.current?.querySelector<HTMLButtonElement>(`[data-menu-id="${openSub ?? ""}"]`)?.focus({ preventScroll: true });
    }
  };

  const sub = items.find((i) => i.id === openSub);
  return createPortal(
    <>
      <div
        ref={root}
        className="context-menu card-action-menu"
        role="menu"
        aria-label={`Actions for #${ticket.number} ${ticket.title || "card"}`.trim()}
        data-ticket-id={ticket.id}
        style={place ? { left: `${place.left}px`, top: `${place.top}px` } : { visibility: "hidden" }}
        onKeyDown={(event) => keyDown(event, false)}
        // The menu key pressed again inside the menu isn't the browser's menu.
        onContextMenu={(event) => event.preventDefault()}
      >
        <ItemList
          items={items}
          openId={openSub}
          onRun={run}
          onHover={(item) => {
            cancelClose();
            if (item.children) setOpenSub(item.id);
            else closeTimer.current = setTimeout(() => setOpenSub(null), HOVER_CLOSE_MS);
          }}
          onFocusItem={(item) => {
            cancelClose();
            setOpenSub(item.children ? item.id : null);
          }}
        />
      </div>
      {sub?.children ? (
        <Submenu ownerRef={root} subRef={subRef} itemId={sub.id} onEnter={cancelClose} onKeyDown={(event) => keyDown(event, true)}>
          <ItemList items={sub.children} openId={null} onRun={run} />
        </Submenu>
      ) : null}
    </>,
    document.body
  );
}

function Submenu({ ownerRef, subRef, itemId, onEnter, onKeyDown, children }: { ownerRef: React.RefObject<HTMLDivElement | null>; subRef: React.RefObject<HTMLDivElement | null>; itemId: string; onEnter: () => void; onKeyDown: (event: KeyboardEvent<HTMLElement>) => void; children: ReactNode }) {
  const [place, setPlace] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  useLayoutEffect(() => {
    const trigger = ownerRef.current?.querySelector(`[data-menu-id="${itemId}"]`);
    const el = subRef.current;
    if (!trigger || !el) return;
    el.style.maxHeight = `${Math.max(0, innerHeight - MARGIN * 2)}px`;
    const box = el.getBoundingClientRect();
    setPlace(placeSubmenu(trigger.getBoundingClientRect(), box.width, box.height, innerWidth, innerHeight));
  }, [ownerRef, subRef, itemId]);
  return (
    <div
      ref={subRef}
      className="context-menu card-action-submenu"
      role="menu"
      style={place ? { left: `${place.left}px`, top: `${place.top}px`, maxHeight: `${place.maxHeight}px` } : { left: 0, top: 0 }}
      onPointerEnter={onEnter}
      onPointerOver={onEnter}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {children}
    </div>
  );
}

function ItemList({ items, openId, onRun, onHover, onFocusItem }: { items: Item[]; openId: string | null; onRun: (item: Item) => void; onHover?: (item: Item) => void; onFocusItem?: (item: Item) => void }) {
  return (
    <ul className="card-action-menu-list" role="none">
      {items.map((item) => {
        const hasChildren = Boolean(item.children?.length);
        const choice = item.checked !== undefined;
        return (
          <Fragment key={item.id}>
            {item.separated ? <li className="flyout-separator" role="separator" /> : null}
            <li className="card-action-menu-item" role="none" onPointerOver={() => onHover?.(item)}>
              <button
                type="button"
                // ss-ui's menu row: the card's own choice wears the ring, an open submenu's item the active tint.
                className={`flyout-item card-action-button${item.checked ? " is-current" : ""}${hasChildren && openId === item.id ? " is-active" : ""}`}
                role={choice ? "menuitemradio" : "menuitem"}
                data-menu-id={item.id}
                data-danger={item.danger ? "" : undefined}
                disabled={item.disabled}
                aria-checked={choice ? item.checked : undefined}
                aria-haspopup={hasChildren ? "menu" : undefined}
                aria-expanded={hasChildren ? openId === item.id : undefined}
                onFocus={() => onFocusItem?.(item)}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onRun(item);
                }}
              >
                <span className="card-action-label">{item.pill ?? item.label}</span>
                {hasChildren ? (
                  <span className="card-action-arrow" aria-hidden="true">
                    ›
                  </span>
                ) : null}
              </button>
            </li>
          </Fragment>
        );
      })}
    </ul>
  );
}
