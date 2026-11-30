// The topbar: the logo (the quick menu), then search, New Card, the board
// menu, the bell, Settings and Help, and the account menu where a host with
// accounts gives one. Help is its question mark alone; below 800 px Settings
// and the rest show only their icons, so each carries its name.

import { lazy, Suspense, useEffect } from "react";
import { QuickMenuLogo } from "../quick-menu/QuickMenu.tsx";
import { useBoard, useOrbit, useUi } from "../orbit/context.tsx";
import { useUpdateAvailable } from "../settings/update-check.ts";
import { BoardMenu } from "./BoardMenu.tsx";
import { useNewCardKey } from "./new-card-key.ts";
import { Search } from "./Search.tsx";

export function Topbar() {
  const app = useOrbit();
  const loaded = useBoard((s) => s.data !== null);
  const noBoards = useBoard((s) => s.data !== null && s.data.boards.length === 0);
  const creating = useUi((s) => s.popover === "create");
  const update = useUpdateAvailable();
  useNewCardKey();

  // Before any board, the header offers only the board menu (styles.css hides New Card and search).
  useEffect(() => {
    if (loaded) document.documentElement.toggleAttribute("data-no-boards", noBoards);
  }, [loaded, noBoards]);

  return (
    <header className="topbar">
      <div className="brand" aria-label="Orbit">
        <QuickMenuLogo />
      </div>
      <div className="controls">
        <span className="topbar-controls-gap" aria-hidden="true" />
        <Search />
        <button
          id="newTicketBtn"
          type="button"
          className="topbar-btn topbar-ctl-shrink"
          data-variant="cta"
          aria-label="New Card"
          aria-keyshortcuts="n"
          onClick={(event) => {
            event.stopPropagation();
            if (creating) app.closePopover("create");
            else app.openCreate("");
          }}
        >
          <span className="btn-plus" aria-hidden="true" />
          <span className="topbar-btn-label">New Card</span>
        </button>
        <BoardMenu />
        {/* The build's own constant, so the browser edition's build drops the bell whole. */}
        {__ORBIT_EDITION__ === "full" ? <Bell /> : null}
        <button
          id="settingsBtn"
          type="button"
          className="topbar-btn topbar-ctl-shrink"
          data-variant="translucent"
          aria-label="Settings"
          onClick={() => {
            app.closePopovers();
            void app.openSettings();
          }}
        >
          <svg className="topbar-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12.22 2h-.44a2 2 0 00-2 2v.18a2 2 0 01-1 1.73l-.43.25a2 2 0 01-2 0l-.15-.08a2 2 0 00-2.73.73l-.22.38a2 2 0 00.73 2.73l.15.1a2 2 0 011 1.72v.51a2 2 0 01-1 1.74l-.15.09a2 2 0 00-.73 2.73l.22.38a2 2 0 002.73.73l.15-.08a2 2 0 012 0l.43.25a2 2 0 011 1.73V20a2 2 0 002 2h.44a2 2 0 002-2v-.18a2 2 0 011-1.73l.43-.25a2 2 0 012 0l.15.08a2 2 0 002.73-.73l.22-.39a2 2 0 00-.73-2.73l-.15-.08a2 2 0 01-1-1.74v-.5a2 2 0 011-1.74l.15-.09a2 2 0 00.73-2.73l-.22-.38a2 2 0 00-2.73-.73l-.15.08a2 2 0 01-2 0l-.43-.25a2 2 0 01-1-1.73V4a2 2 0 00-2-2z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          <span className="topbar-btn-label">Settings</span>
          <span className="topbar-update-dot" title="Update available" hidden={!update} />
        </button>
        <button
          id="helpBtn"
          type="button"
          className="topbar-btn topbar-ctl-shrink"
          data-variant="translucent"
          aria-haspopup="dialog"
          aria-controls="helpDialog"
          aria-label="Help"
          title="Help"
          onClick={() => app.ui.setState({ helpOpen: true })}
        >
          <svg className="topbar-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3" />
            <path d="M12 17h.01" />
          </svg>
        </button>
        <AccountMenu />
      </div>
    </header>
  );
}

// The account menu shows only where a host signs people in (never in the browser edition) and never
// before the board paints, so it stays out of the first load.
const AccountMenuFor = lazy(() => import("../account/AccountMenu.tsx").then((m) => ({ default: m.AccountMenuFor })));

function AccountMenu() {
  const host = useBoard((s) => s.data?.host ?? null);
  if (!host) return null;
  return (
    <Suspense fallback={<AccountMenuPlaceholder />}>
      <AccountMenuFor host={host} />
    </Suspense>
  );
}

// The bell: what others did on every board. Only where others write (a computer's or a host's Orbit;
// in the browser edition nobody else does) and not in another page's frame, whose host shows Orbit's
// lines in a bell of its own. Its button loads once the board has painted, its panel on first open.
const BellFor = /* @__PURE__ */ lazy(() => import("../bell/Bell.tsx"));

function Bell() {
  const loaded = useBoard((s) => s.data !== null);
  if (window.parent !== window) return null;
  return loaded ? (
    <Suspense fallback={<BellPlaceholder />}>
      <BellFor />
    </Suspense>
  ) : (
    <BellPlaceholder />
  );
}

/** Holds the bell's place, the button's size, until it loads: the top bar doesn't move. */
function BellPlaceholder() {
  return <span className="topbar-menu bell bell-slot" aria-hidden="true" />;
}

/** Holds the account button's place while its menu loads, so the top bar doesn't move. */
function AccountMenuPlaceholder() {
  return (
    <div className="topbar-menu account-menu" aria-hidden="true">
      <button type="button" className="topbar-btn topbar-ctl-shrink" data-variant="translucent" tabIndex={-1} disabled>
        <svg className="topbar-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0116 0" />
        </svg>
        <span className="topbar-btn-label">Account</span>
      </button>
    </div>
  );
}
