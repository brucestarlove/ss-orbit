// The topbar: the logo (the quick menu), Notes For You, search, New Card, the
// board menu, the theme button, Help and Settings. On a phone Help and
// Settings show only their icons, so each carries its name.

import { useEffect } from "react";
import { QuickMenuLogo } from "../quick-menu/QuickMenu.tsx";
import { useBoard, useOrbit, useUi } from "../orbit/context.tsx";
import { useUpdateAvailable } from "../settings/update-check.ts";
import { BoardMenu } from "./BoardMenu.tsx";
import { NotesPopover, NotesStrip } from "./Notes.tsx";
import { Search } from "./Search.tsx";

export function Topbar() {
  const app = useOrbit();
  const loaded = useBoard((s) => s.data !== null);
  const noBoards = useBoard((s) => s.data !== null && s.data.boards.length === 0);
  const creating = useUi((s) => s.popover === "create");
  const update = useUpdateAvailable();

  // Before any board, the header offers only the board menu (styles.css hides New Card and search).
  useEffect(() => {
    if (loaded) document.documentElement.toggleAttribute("data-no-boards", noBoards);
  }, [loaded, noBoards]);

  return (
    <header className="topbar">
      <div className="brand" aria-label="Orbit">
        <QuickMenuLogo />
        <NotesPopover />
      </div>
      <div className="controls">
        <NotesStrip />
        <span className="topbar-controls-gap" aria-hidden="true" />
        <Search />
        <button
          id="newTicketBtn"
          type="button"
          className="topbar-btn topbar-ctl-shrink"
          data-variant="cta"
          aria-label="New Card"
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
        {/* ss-ui's sun/moon button: @starlove/ui/prefs flips the theme on its
            click and says what a press will do. The icons are Orbit's. */}
        <button id="themeToggle" type="button" className="topbar-btn topbar-ctl-shrink" data-variant="theme" data-theme-toggle aria-label="Switch theme">
          <svg className="topbar-icon" data-icon="sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="12" cy="12" r="5" />
            <path d="M12 1v2m0 18v2M4.2 4.2l1.4 1.4m12.8 12.8l1.4 1.4M1 12h2m18 0h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" />
          </svg>
          <svg className="topbar-icon" data-icon="moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
          </svg>
        </button>
        <button
          id="helpBtn"
          type="button"
          className="topbar-btn topbar-ctl-shrink"
          data-variant="translucent"
          aria-haspopup="dialog"
          aria-controls="helpDialog"
          aria-label="Help"
          onClick={() => app.ui.setState({ helpOpen: true })}
        >
          <svg className="topbar-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3" />
            <path d="M12 17h.01" />
          </svg>
          <span className="topbar-btn-label">Help</span>
        </button>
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
      </div>
    </header>
  );
}
