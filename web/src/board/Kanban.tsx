// The board: a lane per state, each with its cards (epics with their
// children under them), or the welcome when there are no boards yet.

import { lazy, Suspense, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import type { ReactNode } from "react";
import type { State } from "../../../src/core/model.ts";
import { features } from "../config.ts";
import { canonicalTicketType, ticketLabel } from "../lib/format.ts";
import { useBoard, useCurrentBoard, useOrbit, useVisibleStates } from "../orbit/context.tsx";
import type { Ticket } from "../orbit/stores.ts";
import { TypeIcon } from "../ui/icons.tsx";
import { AddLaneColumn } from "./AddLane.tsx";
import { Card } from "./Card.tsx";
import { LaneHeader } from "./LaneHeader.tsx";
import type { Side } from "./LaneHeader.tsx";
import { useBoardPan } from "./useBoardPan.ts";
import { useCardDrag } from "./useCardDrag.ts";
import type { CardDrag } from "./useCardDrag.ts";
import { useLaneDrag } from "./useLaneDrag.ts";

// A lane named in place is made from a lane's menu, so its code loads then.
const NewLane = lazy(() => import("./NewLane.tsx").then((m) => ({ default: m.NewLane })));

export function Kanban() {
  const app = useOrbit();
  const loaded = useBoard((s) => s.data !== null);
  const noBoards = useBoard((s) => s.data !== null && s.data.boards.length === 0);
  const boardId = useBoard((s) => s.boardId);
  const aiEnabled = useCurrentBoard()?.ai_enabled !== 0;
  const states = useVisibleStates();
  const drag = useCardDrag(app);
  const ref = useRef<HTMLDivElement>(null);
  useBoardPan(ref);
  const laneDrag = useLaneDrag(ref, app);
  // A lane being named beside another: it exists only once it has a name, so a live change can't take it away.
  const [draft, setDraft] = useState<{ boardId: string; anchorId: string; side: Side } | null>(null);
  const laneNodes: ReactNode[] = [];
  for (const [index, state] of states.entries()) {
    const here = draft && draft.boardId === boardId && draft.anchorId === state.id ? draft : null;
    if (here?.side === "before") laneNodes.push(
        <Suspense key="draft" fallback={null}>
          <NewLane anchorId={state.id} side="before" onClose={() => setDraft(null)} />
        </Suspense>
      );
    laneNodes.push(
      <Lane key={state.id} state={state} drag={drag} index={index} total={states.length} aiEnabled={aiEnabled} dragging={laneDrag?.id === state.id} onAddBeside={(anchorId, side) => setDraft({ boardId, anchorId, side })} />
    );
    if (here?.side === "after") laneNodes.push(
        <Suspense key="draft" fallback={null}>
          <NewLane anchorId={state.id} side="after" onClose={() => setDraft(null)} />
        </Suspense>
      );
  }
  const showLanes = loaded && !noBoards;
  return (
    <div ref={ref} id="kanban" className="kanban" aria-live="polite" onDragOver={drag.over} onDrop={drag.drop}>
      {showLanes ? laneNodes : loaded ? <FirstRun /> : null}
      {showLanes ? <AddLaneColumn /> : null}
      {laneDrag ? <div className="lane-drop-marker" aria-hidden="true" style={{ left: `${laneDrag.marker.left}px`, top: `${laneDrag.marker.top}px`, height: `${laneDrag.marker.height}px` }} /> : null}
      {laneDrag ? (
        <div className="lane-drag-chip" aria-hidden="true" style={{ left: `min(${laneDrag.x + 14}px, calc(100vw - 10rem))`, top: `${laneDrag.y + 14}px` }}>
          {laneDrag.name}
        </div>
      ) : null}
    </div>
  );
}

function FirstRun() {
  const app = useOrbit();
  // An upgrader's boards waiting in an older Orbit's folder: the way to bring them, where they look first.
  const older = useBoard((s) => s.data?.meta.older_data === true);
  return (
    <section className="orbit-first-run" aria-labelledby="firstRunTitle">
      <span className="orbit-first-run-eyebrow">WELCOME TO ORBIT</span>
      <h1 id="firstRunTitle">A place for what you’re building.</h1>
      <p>Create a board or bring one with you.</p>
      {older ? (
        <p className="orbit-first-run-older">
          Your boards from an older Orbit are in <code>~/.orbit</code>: bring them here with <code>orbit migrate</code>.
        </p>
      ) : null}
      <div className="orbit-first-run-actions">
        <button type="button" data-first-run="new" onClick={(event) => {
          event.stopPropagation();
          app.openBoardMenu("new");
        }}>
          Create a board
        </button>
        <button type="button" data-variant="ghost" data-first-run="import" onClick={(event) => {
          event.stopPropagation();
          app.openBoardMenu("export");
        }}>
          Import a board
        </button>
      </div>
      <p className="orbit-first-run-agents">Then tell your AI agents once, and they keep the board with you as they work.</p>
    </section>
  );
}

interface LaneProps {
  state: State;
  drag: CardDrag;
  index: number;
  total: number;
  aiEnabled: boolean;
  dragging: boolean;
  onAddBeside: (laneId: string, side: Side) => void;
}

function Lane({ state, drag, index, total, aiEnabled, dragging, onAddBeside }: LaneProps) {
  const app = useOrbit();
  const tickets = useBoard((s) => s.lanes[state.id]);
  const epics = useBoard(useShallow((s) => (s.data?.tickets ?? []).filter((t) => t.board_id === s.boardId && canonicalTicketType(t.type) === "epic")));
  const isAiReady = state.name === "AI Ready";
  const count = tickets?.length ?? 0;
  const headingId = `lane-${state.id}`;
  return (
    <section
      className={`column lane${isAiReady ? " column--ai-ready" : ""}${dragging ? " is-lane-dragging" : ""}`}
      data-flat=""
      data-accent={isAiReady ? "ai-ready" : undefined}
      data-state-id={state.id}
      data-state-name={state.name}
      aria-labelledby={headingId}
    >
      <LaneHeader state={state} headingId={headingId} isAiReady={isAiReady} cardCount={count} index={index} total={total} aiEnabled={aiEnabled} onAddBeside={onAddBeside} />
      {/* The cards scroll in a body of their own under the header, so none passes behind the lane's name. */}
      <div className="lane-body" data-scrollable="">
        {count === 0 || !tickets ? <EmptyState laneName={state.name} /> : <LaneBody tickets={tickets} epicList={epics} drag={drag} />}
        <button type="button" className="add-card-phantom" data-add-to-state={state.id} onClick={(event) => {
          event.stopPropagation();
          app.openCreate(state.id);
        }}>
          + Add a card
        </button>
      </div>
    </section>
  );
}

/**
 * The lane's cards, with epics in mind: an epic's children in this lane sit
 * under it; children whose epic is in another lane sit under a small header
 * naming it, so the family still shows.
 */
function LaneBody({ tickets, epicList, drag }: { tickets: Ticket[]; epicList: Ticket[]; drag: CardDrag }) {
  const epics = new Map(epicList.map((t) => [t.id, t]));
  const epicsHere = new Set(tickets.filter((t) => canonicalTicketType(t.type) === "epic").map((t) => t.id));
  const childrenOf = new Map<string, Ticket[]>();
  for (const t of tickets) {
    if (t.parent_ticket_id && epics.has(t.parent_ticket_id)) {
      const list = childrenOf.get(t.parent_ticket_id) ?? [];
      list.push(t);
      childrenOf.set(t.parent_ticket_id, list);
    }
  }
  const done = new Set<string>();
  const blocks: ReactNode[] = [];
  for (const t of tickets) {
    if (done.has(t.id)) continue;
    if (canonicalTicketType(t.type) === "epic") {
      const children = childrenOf.get(t.id) ?? [];
      blocks.push(<Card key={t.id} ticket={t} drag={drag} />);
      if (children.length) {
        blocks.push(
          <div key={`${t.id}:children`} className="epic-children">
            {children.map((c) => (
              <Card key={c.id} ticket={c} asEpicChild drag={drag} />
            ))}
          </div>
        );
        for (const c of children) done.add(c.id);
      }
      done.add(t.id);
      continue;
    }
    // A child whose epic is in this lane comes with its epic.
    if (t.parent_ticket_id && epicsHere.has(t.parent_ticket_id)) continue;
    const epic = t.parent_ticket_id ? epics.get(t.parent_ticket_id) : undefined;
    if (epic) {
      const siblings = childrenOf.get(epic.id) ?? [];
      blocks.push(<EpicMiniHeader key={`${epic.id}:header`} epic={epic} />);
      blocks.push(
        <div key={`${epic.id}:children`} className="epic-children">
          {siblings.map((c) => (
            <Card key={c.id} ticket={c} asEpicChild drag={drag} />
          ))}
        </div>
      );
      for (const c of siblings) done.add(c.id);
      continue;
    }
    blocks.push(<Card key={t.id} ticket={t} drag={drag} />);
    done.add(t.id);
  }
  return <>{blocks}</>;
}

function EpicMiniHeader({ epic }: { epic: Ticket }) {
  const app = useOrbit();
  return (
    <div className="epic-mini-header" data-ticket-id={epic.id} title="Open epic" onClick={() => {
      app.closePopover("create");
      void app.openTicket(epic.id);
    }}>
      <div className="card-type-id type-pill-epic">
        <TypeIcon type="epic" />
        <span className="card-type-label">EPIC</span>
      </div>
      <span className="ticket-number">{ticketLabel(epic)}</span>
      <span className="epic-mini-title">{epic.title}</span>
    </div>
  );
}

interface Flair {
  icon: ReactNode;
  title: string;
  subtitle: string;
  action?: boolean;
}

function flairFor(laneName: string): Flair {
  const name = laneName.toLowerCase();
  if (name === "ai ready") {
    return {
      icon: (
        <svg className="empty-state-icon ai-sparkle" viewBox="0 0 24 24">
          <path d="M12 3L14.5 9L21 11.5L14.5 14L12 20L9.5 14L3 11.5L9.5 9L12 3Z" fill="currentColor" opacity="0.65" />
          <circle cx="12" cy="11.5" r="1.8" fill="#fff" />
        </svg>
      ),
      title: "Ready for agents",
      subtitle: "Cards with a goal and a “done when”, for an agent to take",
      action: features.ai
    };
  }
  if (name.includes("progress")) {
    return {
      icon: (
        <svg className="empty-state-icon orbit" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="10" fill="currentColor" opacity="0.9" />
          <circle className="ring" cx="50" cy="50" r="30" stroke="currentColor" strokeDasharray="4 6" />
          <circle className="satellite" cx="80" cy="50" r="4" fill="currentColor" />
        </svg>
      ),
      title: "Work in progress",
      subtitle: "Cards someone is working on, you or an agent"
    };
  }
  if (name.includes("review")) {
    return {
      icon: (
        <svg className="empty-state-icon star" viewBox="0 0 24 24">
          <path d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z" fill="currentColor" />
        </svg>
      ),
      title: "Under review",
      subtitle: "Cards wait here for a person to check"
    };
  }
  if (name.includes("todo") || name.includes("backlog")) {
    return {
      icon: (
        <svg className="empty-state-icon ai-sparkle" viewBox="0 0 24 24">
          <path d="M12 3L14.5 9L21 11.5L14.5 14L12 20L9.5 14L3 11.5L9.5 9L12 3Z" fill="currentColor" opacity="0.5" />
          <path d="M19 8L20 10L21 8L20 6L19 8ZM19 16L20 18L21 16L20 14L19 16ZM5 8L6 10L7 8L6 6L5 8Z" fill="currentColor" />
        </svg>
      ),
      title: "Ready for launch",
      subtitle: "Add a card, or ask your agent to plan some"
    };
  }
  if (name.includes("done") || name.includes("finished")) {
    return {
      icon: (
        <svg className="empty-state-icon" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="10" />
          <path d="M8 12L11 15L16 9" />
        </svg>
      ),
      title: "Done",
      subtitle: "Move finished cards here"
    };
  }
  if (name.includes("cancel")) {
    return {
      icon: (
        <svg className="empty-state-icon" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="10" opacity="0.2" />
          <path d="M15 9L9 15M9 9l6 6" />
        </svg>
      ),
      title: "Not moving forward",
      subtitle: "Parked or replaced"
    };
  }
  return {
    icon: (
      <svg className="empty-state-icon" viewBox="0 0 24 24">
        <path d="M18 6L6 18M6 6l12 12" opacity="0.5" />
      </svg>
    ),
    title: "Nothing here yet",
    subtitle: "Add a card, or drag one in"
  };
}

function EmptyState({ laneName }: { laneName: string }) {
  const app = useOrbit();
  const flair = flairFor(laneName);
  return (
    <div className="column-empty-state">
      <div className="empty-state-visual">
        <div className="empty-state-glow" />
        {flair.icon}
      </div>
      <div className="empty-state-title">{flair.title}</div>
      <div className="empty-state-subtitle">{flair.subtitle}</div>
      {flair.action ? (
        <button type="button" className="empty-state-action" data-variant="ghost" data-connect-agents="" onClick={(event) => {
          event.stopPropagation();
          void app.openConnectAgents();
        }}>
          Connect your agents
        </button>
      ) : null}
    </div>
  );
}
