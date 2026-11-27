// The drawer on the right: a card's detail, or Settings. It slides in when
// the address names a card or Settings, and out again (keeping what it showed
// until it has gone). DrawerShell is its header and body, filled by the card
// and by Settings.

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useOrbit, useUi } from "../orbit/context.tsx";
import { CloseIcon } from "../ui/icons.tsx";

// The card and Settings load when first opened, so the board paints sooner;
// the build's warm-up fetches them once the board is up.
const CardDetail = lazy(() => import("../card/CardDetail.tsx").then((m) => ({ default: m.CardDetail })));
const SettingsPanel = lazy(() => import("../settings/SettingsPanel.tsx").then((m) => ({ default: m.SettingsPanel })));

type Shown = { view: "ticket"; ticketId: string } | { view: "settings" };

export function Drawer() {
  const app = useOrbit();
  const view = useUi((s) => s.route.view);
  const ticketId = useUi((s) => s.route.ticketId);
  const target: Shown | null = view === "ticket" && ticketId ? { view: "ticket", ticketId } : view === "settings" ? { view: "settings" } : null;
  const targetKey = target ? (target.view === "ticket" ? `t:${target.ticketId}` : "settings") : "";
  // What the drawer shows: the target, or while it slides out, what it showed last.
  const [last, setLast] = useState<{ key: string; shown: Shown } | null>(null);
  if (target && last?.key !== targetKey) setLast({ key: targetKey, shown: target });
  const shown = target ?? last?.shown ?? null;
  const [slidIn, setSlidIn] = useState(false);
  const open = slidIn && target !== null;
  const aside = useRef<HTMLElement>(null);

  const hasTarget = target !== null;
  useEffect(() => {
    if (hasTarget) {
      const frame = requestAnimationFrame(() => setSlidIn(true));
      return () => cancelAnimationFrame(frame);
    }
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      setSlidIn(false);
      setLast(null);
    };
    const el = aside.current;
    el?.addEventListener("transitionend", finish, { once: true });
    const timer = setTimeout(finish, 360);
    return () => {
      clearTimeout(timer);
      el?.removeEventListener("transitionend", finish);
    };
    // A new target (another card) runs it again, so a slide-out in progress stops.
  }, [hasTarget, targetKey]);

  const mode = shown?.view;
  return (
    <>
      <div id="drawerBackdrop" className={`drawer-backdrop${open ? " is-visible" : ""}`} hidden={!shown} aria-hidden="true" onClick={() => void app.closeDrawer()} />
      <aside ref={aside} id="drawer" className={`drawer${open ? " is-open" : ""}${mode ? " is-wide" : ""}${mode === "settings" ? " is-settings" : ""}`} hidden={!shown} aria-label="Panel">
        <Suspense fallback={null}>
          {shown?.view === "ticket" ? <CardDetail key={shown.ticketId} ticketId={shown.ticketId} /> : null}
          {shown?.view === "settings" ? <SettingsPanel /> : null}
        </Suspense>
      </aside>
    </>
  );
}

export interface DrawerTab {
  id: string;
  label: string;
}

interface DrawerShellProps {
  /** What the title block holds: an eyebrow (.drawer-eyebrow), the title (h2.drawer-title.drawer-title-text), a subtitle (.drawer-subtitle). */
  titleBlock: ReactNode;
  tabs?: DrawerTab[];
  activeTab?: string;
  onTabSelect?: (id: string) => void;
  /** The trash button in the header (a card's drawer). */
  onArchive?: () => void;
  /** The move-to-another-board button in the header (a card's drawer, when there is another board). */
  onMove?: () => void;
  /** The copy-link button in the header (a card's drawer). */
  onCopyLink?: () => void;
  children: ReactNode;
}

/** The drawer's header (title, tabs, archive and close) and its scrolling body. */
export function DrawerShell({ titleBlock, tabs, activeTab, onTabSelect, onArchive, onMove, onCopyLink, children }: DrawerShellProps) {
  const app = useOrbit();
  const tabsRef = useRef<HTMLElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  useTabsScroll(tabsRef, shellRef, Boolean(tabs?.length), activeTab ?? "");
  return (
    <>
      <header className="drawer-header">
        <div id="drawerTitleBlock" className="drawer-title-block">
          {titleBlock}
        </div>
        <div ref={shellRef} id="drawerTabsShell" className="drawer-tabs-shell" hidden={!tabs?.length}>
          <nav ref={tabsRef} id="drawerTabs" className="drawer-tabs" role="tablist">
            {tabs?.map((tab) => (
              <button key={tab.id} type="button" role="tab" className={`drawer-tab ${tab.id === activeTab ? "is-active" : ""}`} data-drawer-tab={tab.id} aria-selected={tab.id === activeTab} onClick={() => onTabSelect?.(tab.id)}>
                {tab.label}
              </button>
            ))}
          </nav>
        </div>
        <button type="button" id="drawerCopyLinkBtn" className="drawer-copy-link" aria-label="Copy link" title="Copy link" hidden={!onCopyLink} onClick={onCopyLink}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5" />
            <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" />
          </svg>
        </button>
        <button type="button" id="drawerMoveBtn" className="drawer-move" aria-label="Move to another board" title="Move to another board" hidden={!onMove} onClick={onMove}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M8 12h8" />
            <path d="m12 16 4-4-4-4" />
          </svg>
        </button>
        <button type="button" id="drawerArchiveBtn" className="drawer-archive" aria-label="Archive card" title="Archive card" hidden={!onArchive} onClick={onArchive}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 6h18" />
            <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            <path d="M10 11v6" />
            <path d="M14 11v6" />
          </svg>
        </button>
        <button type="button" id="drawerCloseBtn" className="drawer-close" aria-label="Close panel" onClick={() => void app.closeDrawer()}>
          <CloseIcon />
        </button>
      </header>
      <div id="drawerInner" className="drawer-inner">
        {children}
      </div>
    </>
  );
}

/**
 * The tab strip scrolls sideways when it overflows: fades at the edges that
 * can scroll, a vertical wheel pans it, and a drag pans it (a small threshold
 * keeps clicks on tabs). The active tab is kept in view.
 */
function useTabsScroll(tabsRef: React.RefObject<HTMLElement | null>, shellRef: React.RefObject<HTMLDivElement | null>, enabled: boolean, activeTab: string): void {
  useEffect(() => {
    const tabs = tabsRef.current;
    const shell = shellRef.current;
    if (!enabled || !tabs || !shell) return;
    const controller = new AbortController();
    const { signal } = controller;
    const sync = (): void => {
      const max = tabs.scrollWidth - tabs.clientWidth;
      if (max <= 1) {
        shell.classList.remove("can-scroll-left", "can-scroll-right");
        return;
      }
      shell.classList.toggle("can-scroll-left", tabs.scrollLeft > 1);
      shell.classList.toggle("can-scroll-right", tabs.scrollLeft < max - 1);
    };
    tabs.addEventListener("scroll", sync, { passive: true, signal });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    observer?.observe(tabs);
    tabs.addEventListener(
      "wheel",
      (event) => {
        if (event.defaultPrevented || event.ctrlKey || tabs.scrollWidth <= tabs.clientWidth) return;
        const delta = event.deltaX || event.deltaY;
        if (!delta) return;
        event.preventDefault();
        const px = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? delta * 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? delta * Math.max(tabs.clientWidth, 1) : delta;
        tabs.scrollLeft += px;
      },
      { passive: false, signal }
    );
    let active = false;
    let dragged = false;
    let startX = 0;
    let startScroll = 0;
    let pointerId = 0;
    tabs.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0 || tabs.scrollWidth <= tabs.clientWidth) return;
        dragged = false;
        active = true;
        pointerId = event.pointerId;
        startX = event.clientX;
        startScroll = tabs.scrollLeft;
      },
      { signal }
    );
    tabs.addEventListener(
      "pointermove",
      (event) => {
        if (!active || event.pointerId !== pointerId) return;
        const delta = event.clientX - startX;
        if (!dragged && Math.abs(delta) > 4) {
          dragged = true;
          try {
            tabs.setPointerCapture(pointerId);
          } catch {
            // Some browsers can't capture here; the drag still pans.
          }
          tabs.classList.add("is-grabbing");
        }
        if (dragged) {
          event.preventDefault();
          tabs.scrollLeft = startScroll - delta;
        }
      },
      { signal }
    );
    const end = (event: PointerEvent): void => {
      if (!active || event.pointerId !== pointerId) return;
      active = false;
      tabs.classList.remove("is-grabbing");
      try {
        tabs.releasePointerCapture(pointerId);
      } catch {
        // Nothing was captured.
      }
    };
    tabs.addEventListener("pointerup", end, { signal });
    tabs.addEventListener("pointercancel", end, { signal });
    tabs.addEventListener("pointerleave", end, { signal });
    tabs.addEventListener(
      "click",
      (event) => {
        if (!dragged) return;
        event.stopPropagation();
        event.preventDefault();
        dragged = false;
      },
      { capture: true, signal }
    );
    const frame = requestAnimationFrame(sync);
    return () => {
      controller.abort();
      observer?.disconnect();
      cancelAnimationFrame(frame);
      shell.classList.remove("can-scroll-left", "can-scroll-right");
      tabs.classList.remove("is-grabbing");
    };
  }, [tabsRef, shellRef, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const frame = requestAnimationFrame(() => tabsRef.current?.querySelector(".drawer-tab.is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [tabsRef, enabled, activeTab]);
}
