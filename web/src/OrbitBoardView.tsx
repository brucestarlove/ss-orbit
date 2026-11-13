// The board view: Orbit's whole workspace (topbar, board, drawer, dialogs)
// for one OrbitClient. The full edition mounts it over HTTP, the browser
// edition over its in-page Orbit; a host such as the Suite can mount it with
// its own client.

import { useEffect, useState } from "react";
import { Toaster } from "@starlove/ui-react/toaster";
import type { OrbitClient } from "../../src/client/types.ts";
import { CardActionMenu } from "./board/CardActionMenu.tsx";
import { ArtifactDrawer } from "./card/ArtifactDrawer.tsx";
import { Kanban } from "./board/Kanban.tsx";
import { Drawer } from "./drawer/Drawer.tsx";
import { OrbitApp } from "./orbit/app.ts";
import { OrbitContext, useOrbit, useUi } from "./orbit/context.tsx";
import { QuickMenu } from "./quick-menu/QuickMenu.tsx";
import { checkForUpdate } from "./settings/update-check.ts";
import { CreateCard } from "./topbar/CreateCard.tsx";
import { Dialogs } from "./topbar/Dialogs.tsx";
import { Topbar } from "./topbar/Topbar.tsx";
import { ErrorBoundary, WorkspaceFailed } from "./ui/ErrorBoundary.tsx";

/** The workspace for a client; `app`, when given, is one made (and primed) for that client already. */
export function OrbitBoardView({ client, app: made }: { client: OrbitClient; app?: OrbitApp }) {
  const [app] = useState(() => made ?? new OrbitApp(client));
  useEffect(() => app.start(), [app]);
  useEffect(() => checkForUpdate(app), [app]);
  return (
    <ErrorBoundary fallback={<WorkspaceFailed />}>
      <OrbitContext value={app}>
        <Topbar />
        <QuickMenu />
        <CreateCard />
        <main className="board-main">
          <Kanban />
        </main>
        <footer className="frame-footer" aria-label="Application signature">
          <span className="frame-footer-title">Orbit</span>
          <span className="frame-footer-subtitle">
            <em>a Starscape app</em>
          </span>
        </footer>
        <Drawer />
        <ArtifactDrawer />
        <Dialogs />
        <CardActionMenu />
        <EscapeKey />
        <Toaster position="bottom-right" />
      </OrbitContext>
    </ErrorBoundary>
  );
}

/**
 * Escape closes what's on top: the board menu, then New Card, then the
 * drawer. An inline editor's own Escape cancels its edit and stops there.
 */
function EscapeKey() {
  const app = useOrbit();
  const view = useUi((s) => s.route.view);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const ui = app.ui.getState();
      if (ui.popover === "board-menu" || ui.popover === "create") {
        app.ui.setState({ popover: null });
        return;
      }
      if (ui.popover === "notes") {
        app.ui.setState({ popover: null });
        return;
      }
      if (ui.popover === "quick-menu" || ui.helpOpen || ui.cardMenu) return;
      if (view === "board") return;
      void app.closeDrawer();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [app, view]);
  return null;
}
