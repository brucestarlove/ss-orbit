// A card on the board: its title, number, type and priority, an unread mark,
// and, when it has more to show, a toggle that opens its description, labels
// and family. Pressing the card opens its drawer; dragging it moves it to
// another lane (useCardDrag); its context menu (right-click, a long press,
// the menu key, Shift+F10 or Shift+Enter) has the rest.

import { ErrorBoundary } from "../ui/ErrorBoundary.tsx";
import { renderMarkdown, canonicalTicketType, priorityKeyFor, ticketLabel, typeLabel } from "../lib/format.ts";
import { useUnreadCount } from "../lib/unread.ts";
import { useOrbit, useUi } from "../orbit/context.tsx";
import type { Ticket } from "../orbit/stores.ts";
import { PriorityPill, TypeIcon, UnreadDot } from "../ui/icons.tsx";
import type { CardDrag } from "./useCardDrag.ts";
import { CARD_MENU_KEYS_ID } from "./CardActionMenu.tsx";

interface CardProps {
  ticket: Ticket;
  asEpicChild?: boolean;
  drag: CardDrag;
}

export function Card({ ticket, asEpicChild: epicChild, drag }: CardProps) {
  // Defaults go in the body: the React Compiler skips a component with defaults in its parameters.
  const asEpicChild = epicChild ?? false;
  const app = useOrbit();
  const expanded = useUi((s) => Boolean(s.expanded[ticket.id]));
  const selected = useUi((s) => s.route.view === "ticket" && s.route.ticketId === ticket.id);
  const showPriority = useUi((s) => s.showPriority);
  const unread = useUnreadCount(ticket.board_id, ticket.id);
  const type = canonicalTicketType(ticket.type);
  const hasDescription = Boolean((ticket.description || "").trim());
  // Cards on other boards it waits on; a closed card waits on nothing.
  const waitingOn = ticket.waiting_on?.length && ticket.state_role !== "done" && !/^cancel/i.test(ticket.state_name) ? ticket.waiting_on : null;
  const hasExpandable = hasDescription || ticket.labels.length > 0 || Boolean(ticket.parent_ticket) || ticket.child_count > 0;
  // A menu opened from the keyboard has no pointer: it opens at the card.
  const openMenuAtCard = (card: HTMLElement): void => {
    const box = card.getBoundingClientRect();
    app.closePopover("create");
    app.ui.setState({ cardMenu: { ticketId: ticket.id, x: box.left + 16, y: box.top + 16 } });
  };

  const trigger = (
    <>
      {/* The spaces keep the words apart in the card's text, as a screen reader and search read it. */}
      <span className="ticket-number">{ticketLabel(ticket)}</span>{" "}
      <div className={`card-type-id type-pill-${type}`}>
        <TypeIcon type={ticket.type} />
        <span className="card-type-label">{typeLabel(ticket.type).toUpperCase()}</span>
      </div>{" "}
      {showPriority ? <PriorityPill priority={ticket.priority} /> : null}{" "}
      {ticket.nebula_url ? <span className="card-nebula" role="img" aria-label="Linked to Nebula" title="Linked to a Nebula file or folder" /> : null}
      {waitingOn ? (
        <span className="card-waiting" title={`Waiting on ${waitingOn.map((other) => `${other.board_slug}#${other.number} ${other.title}`).join("; ")}`}>
          waits on {waitingOn[0]?.board_slug}#{waitingOn[0]?.number}
          {waitingOn.length > 1 ? ` +${waitingOn.length - 1}` : ""}
        </span>
      ) : null}{" "}
      {hasExpandable ? (
        <svg className="card-expand-chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      ) : null}
    </>
  );

  return (
    <article
      className={`card type-${type} priority-${priorityKeyFor(ticket.priority)}${expanded ? " is-expanded" : ""}${asEpicChild ? " is-epic-child" : ""} ${selected ? "selected" : ""}`}
      data-variant={type}
      draggable="true"
      data-ticket-id={ticket.id}
      // Reachable by Tab: Enter opens the card (its lane select moves it), and
      // the menu key, Shift+F10 or Shift+Enter opens its menu (Move to). The
      // card handles those keys itself: WebKit sends no contextmenu for them,
      // and a Mac has neither the menu key nor F10 to spare, so Shift+Enter is
      // the one every keyboard has.
      tabIndex={0}
      aria-keyshortcuts="Shift+Enter Shift+F10 ContextMenu"
      aria-describedby={CARD_MENU_KEYS_ID}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
        const menuKey = event.key === "ContextMenu" || (event.shiftKey && (event.key === "F10" || event.key === "Enter"));
        if (menuKey) {
          event.preventDefault();
          event.stopPropagation();
          openMenuAtCard(event.currentTarget);
          return;
        }
        if (event.key !== "Enter" || event.shiftKey) return;
        event.preventDefault();
        app.closePopover("create");
        void app.openTicket(ticket.id);
      }}
      onDragStart={(event) => drag.start(event, ticket.id)}
      onDragEnd={drag.end}
      onClick={(event) => {
        if ((event.target as Element).closest("a")) return;
        if (drag.swallowClick()) {
          event.preventDefault();
          return;
        }
        app.closePopover("create");
        void app.openTicket(ticket.id);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (drag.inFlight()) {
          app.ui.setState({ cardMenu: null });
          return;
        }
        if (event.clientX === 0 && event.clientY === 0) {
          openMenuAtCard(event.currentTarget);
          return;
        }
        app.closePopover("create");
        app.ui.setState({ cardMenu: { ticketId: ticket.id, x: event.clientX, y: event.clientY } });
      }}
    >
      <UnreadDot count={unread} />
      <h3>{ticket.title}</h3>
      <div className="card-meta">
        {hasExpandable ? (
          <button
            type="button"
            className="card-expand-trigger"
            data-variant="card-accordion"
            data-card-toggle=""
            aria-expanded={expanded}
            onClick={(event) => {
              event.stopPropagation();
              event.preventDefault();
              app.toggleExpanded(ticket.id);
            }}
          >
            {trigger}
          </button>
        ) : (
          <div className="card-expand-trigger card-expand-trigger--static">{trigger}</div>
        )}
      </div>
      {hasExpandable && expanded ? <CardExpandable ticket={ticket} /> : null}
    </article>
  );
}

/** A description as markdown; its own component, so the boundary around it catches what the parse throws. */
function CardMarkdown({ text }: { text: string }) {
  return <div className="card-description markdown-body" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
}

/** What an opened card shows: the one costly part (a markdown parse), drawn only when opened. */
function CardExpandable({ ticket }: { ticket: Ticket }) {
  const description = ticket.description || "";
  return (
    <div className="card-expandable">
      {description.trim() ? (
        <ErrorBoundary fallback={<div className="card-description card-description-plain">{description}</div>}>
          <CardMarkdown text={description} />
        </ErrorBoundary>
      ) : null}
      {ticket.labels.length ? (
        <div className="labels">
          {ticket.labels.map((label) => (
            <span key={label.id} className="label" style={{ "--label-color": label.color } as React.CSSProperties}>
              {label.name}
            </span>
          ))}
        </div>
      ) : null}
      {ticket.parent_ticket ? <div className="parent-line">-&gt; {ticketLabel(ticket.parent_ticket)}</div> : null}
      {ticket.child_count ? (
        <div className="child-count">
          {ticket.child_count} feature{ticket.child_count === 1 ? "" : "s"} inside
        </div>
      ) : null}
    </div>
  );
}
