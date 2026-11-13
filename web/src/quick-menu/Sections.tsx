// Quick menu: its sections and how they're laid out. On a wide screen the
// columns side by side (three, or two between 640 and 999 px); on a phone a
// tab per column and one panel. Each section is a region named by its
// heading, with a line of meta beside it.

import { PinnedBody, RecentBody } from "./Boards.tsx";
import type { SectionId } from "./config.ts";
import { Icon } from "./icons.tsx";
import { useMenu } from "./menu-context.ts";
import { TITLES } from "./model.ts";
import { Empty, QM, cssVars } from "./parts.tsx";
import { SessionsBody } from "./Sessions.tsx";
import type { MenuView } from "./state.ts";

const HIDDEN_ALL = "Every section is hidden. Choose Edit to show one.";

function NebulaRow() {
  const { adapter, close } = useMenu();
  return (
    <a data-k="nebula-row" className="qm-app-row" href={adapter.nebulaUrl} target="_blank" rel="noopener" data-act="open-nebula" data-fk="nebula-row" onClick={() => close({ returnFocus: false })}>
      <span className="qm-app-glyph" aria-hidden="true" />
      <span className="qm-app-text">
        <span className="qm-app-title">Notes in Nebula</span>
        <span className="qm-app-meta">Opens Nebula in a new tab</span>
      </span>
      <Icon name="out" />
    </a>
  );
}

function SectionBody({ id }: { id: SectionId }) {
  switch (id) {
    case "sessions":
      return <SessionsBody />;
    case "pinned":
      return <PinnedBody />;
    case "recent":
      return <RecentBody />;
    case "nebula":
      return <NebulaRow />;
  }
}

/** The line beside a section's heading. */
function sectionMeta(id: SectionId, view: MenuView): string {
  switch (id) {
    case "sessions": {
      const parts: string[] = [];
      const w = view.shownSessions.filter((x) => x.state === "waiting").length;
      const k = view.shownSessions.filter((x) => x.state === "working").length;
      if (w) parts.push(`${w} waiting`);
      if (k) parts.push(`${k} working`);
      return parts.join(", ") || "quiet";
    }
    case "pinned":
      return view.pinnedBoards.length === 1 ? "1 board" : `${view.pinnedBoards.length} boards`;
    case "recent":
      return "last active first";
    case "nebula":
      return "notes for your projects";
  }
}

function SectionNode({ id }: { id: SectionId }) {
  const { view, cardId } = useMenu();
  return (
    <section data-k={`sec-${id}`} className="qm-sec" data-sec={id} aria-labelledby={`${cardId}-h-${id}`}>
      <header className="qm-sec-head">
        <h3 className="qm-sec-title" id={`${cardId}-h-${id}`}>
          {TITLES[id]}
        </h3>
        <span className="qm-sec-meta">{sectionMeta(id, view)}</span>
      </header>
      <div className="qm-sec-body">
        <SectionBody id={id} />
      </div>
    </section>
  );
}

export function ColumnsLayout() {
  const { view } = useMenu();
  const cols = view.displayColumns;
  if (!cols.length) return <Empty key="empty-all" name="empty-all" words={HIDDEN_ALL} />;
  const key = `cols-${cols.length}`;
  return (
    <div key={key} data-k={key} className="qm-cols" style={cssVars({ "--cols": String(cols.length) })}>
      {cols.map((ids, i) => (
        <div key={`col-${i + 1}`} data-k={`col-${i + 1}`} className="qm-col">
          {ids.map((id) => (
            <SectionNode key={`sec-${id}`} id={id} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** A phone tab. Tabs carry no data-k: they don't fly, the ink does. */
function Tab({ ids, i }: { ids: SectionId[]; i: number }) {
  const { view, cardId, actions } = useMenu();
  const title = ids[0] ? TITLES[ids[0]] : "";
  const n = ids.includes("sessions") ? view.waitingCount : 0;
  return (
    <button
      {...QM}
      role="tab"
      className="qm-tab"
      id={`${cardId}-tab-${i}`}
      data-act="tab"
      data-id={String(i)}
      data-fk={`tab-${i}`}
      aria-controls={`${cardId}-panel`}
      aria-label={n ? `${title}, ${n} waiting` : undefined}
      aria-selected={i === view.tab}
      tabIndex={i === view.tab ? 0 : -1}
      onClick={() => actions.selectTab(i)}
      onKeyDown={(e) => actions.onTabKey(e, i)}
    >
      <span className="qm-tab-label">{title}</span>
      <span className="qm-tab-badge" data-state="waiting" hidden={!n}>
        {n ? String(n) : ""}
      </span>
    </button>
  );
}

export function TabsLayout() {
  const { view, cardId } = useMenu();
  const { columns, tab } = view;
  if (!columns.length) return <Empty key="empty-all" name="empty-all" words={HIDDEN_ALL} />;
  return (
    <>
      <div key="tabs" data-k="tabs" className="qm-tabs" role="tablist" aria-label="Sections">
        {columns.map((ids, i) => (
          <Tab key={`tab-${i}`} ids={ids} i={i} />
        ))}
        <span className="qm-tab-ink" aria-hidden="true" style={cssVars({ "--n": String(columns.length), "--i": String(tab) })} />
      </div>
      <div key="panel" data-k="panel" className="qm-panel" role="tabpanel" id={`${cardId}-panel`} tabIndex={-1} aria-labelledby={`${cardId}-tab-${tab}`}>
        {(columns[tab] ?? []).map((id) => (
          <SectionNode key={`sec-${id}`} id={id} />
        ))}
      </div>
    </>
  );
}
