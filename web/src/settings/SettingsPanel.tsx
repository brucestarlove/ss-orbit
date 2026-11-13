// Settings, in the drawer: a tab strip (Lanes, Appearance, Card Archive,
// Notes, Journal, AI on a computer's Orbit, Data) over the chosen tab. The
// tab is in the address (#/b/<slug>/settings/<tab>); pressing one goes there.

import { features } from "../config.ts";
import type { SettingsTab } from "../lib/routes.ts";
import { useCurrentBoard, useOrbit, useUi } from "../orbit/context.tsx";
import { DrawerShell } from "../drawer/Drawer.tsx";
import type { DrawerTab } from "../drawer/Drawer.tsx";
import { AiTab } from "./AiTab.tsx";
import { AppearanceTab } from "./AppearanceTab.tsx";
import { ArchiveTab } from "./ArchiveTab.tsx";
import { DataTab } from "./DataTab.tsx";
import { JournalTab } from "./JournalTab.tsx";
import { LanesTab } from "./LanesTab.tsx";
import { NotesTab } from "./NotesTab.tsx";

const TABS: (DrawerTab & { id: SettingsTab })[] = [
  { id: "lanes", label: "Lanes" },
  { id: "appearance", label: "Appearance" },
  { id: "archive", label: "Card Archive" },
  { id: "notes", label: "Notes" },
  { id: "journal", label: "Journal" },
  ...(features.ai ? [{ id: "ai" as const, label: "AI" }] : []),
  { id: "data", label: "Data" }
];

export function SettingsPanel() {
  const app = useOrbit();
  const board = useCurrentBoard();
  const routeTab = useUi((s) => s.route.tab);
  const savedTab = useUi((s) => s.settingsTab);
  const asked = routeTab || savedTab;
  // AI has no tab where agents can't connect (the browser edition).
  const tab: SettingsTab = asked === "ai" && !features.ai ? "lanes" : asked;

  return (
    <DrawerShell
      titleBlock={<h2 className="drawer-eyebrow">SETTINGS</h2>}
      tabs={TABS}
      activeTab={tab}
      onTabSelect={(id) => {
        const next = TABS.find((t) => t.id === id);
        if (next) void app.openSettings(next.id);
      }}
    >
      {board ? <TabBody key={board.id} tab={tab} /> : null}
    </DrawerShell>
  );
}

function TabBody({ tab }: { tab: SettingsTab }) {
  const board = useCurrentBoard();
  if (!board) return null;
  switch (tab) {
    case "lanes":
      return <LanesTab />;
    case "appearance":
      return <AppearanceTab />;
    case "archive":
      return <ArchiveTab />;
    case "notes":
      return <NotesTab />;
    case "journal":
      return <JournalTab />;
    case "ai":
      return <AiTab board={board} />;
    case "data":
      return <DataTab board={board} />;
  }
}
