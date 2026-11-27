// A card as the drawer and Settings list it: its title, number, type, lane
// and priority, with one action (remove a link, or restore and delete an
// archived card). Pressing it opens the card, unless `onOpen` is left out.

import { canonicalTicketType, priorityKeyFor, stateClassFor, ticketLabel, typeLabel } from "../lib/format.ts";
import { useUnreadCount } from "../lib/unread.ts";
import { useUi } from "../orbit/context.tsx";
import { CloseIcon, PriorityPill, RestoreIcon, TrashIcon, TypeIcon, UnreadDot } from "./icons.tsx";

export interface DetailCardTicket {
  id: string;
  board_id?: string;
  number: number;
  title: string;
  type: string;
  priority: number;
  state_name?: string | null;
  state_role?: string | null;
}

interface DetailCardProps {
  ticket: DetailCardTicket;
  eyebrow?: string;
  /** A remove button: "Remove from epic", "Remove parent epic" or "Remove relation". */
  detach?: { label: "Remove from epic" | "Remove parent epic" | "Remove relation"; onDetach: () => void };
  /** Restore and delete buttons, for an archived card. */
  archive?: { onRestore: () => void; onDelete: () => void };
  onOpen?: () => void;
}

export function DetailCard({ ticket, eyebrow, detach, archive, onOpen }: DetailCardProps) {
  const showPriority = useUi((s) => s.showPriority);
  const unread = useUnreadCount(ticket.board_id ?? "", ticket.id);
  const type = canonicalTicketType(ticket.type);
  return (
    <article
      className={`card card--detail type-${type} priority-${priorityKeyFor(ticket.priority)}`}
      data-variant={type}
      data-open-ticket={onOpen ? ticket.id : undefined}
      onClick={
        onOpen
          ? (event) => {
              if ((event.target as Element).closest("button")) return;
              onOpen();
            }
          : undefined
      }
    >
      <UnreadDot count={unread} />
      {eyebrow ? <span className="card-eyebrow">{eyebrow}</span> : null}
      <h3>{ticket.title}</h3>
      <div className="card-meta">
        <div className="card-expand-trigger card-expand-trigger--static">
          <span className="ticket-number">{ticketLabel(ticket)}</span>
          <div className={`card-type-id type-pill-${type}`}>
            <TypeIcon type={ticket.type} />
            <span className="card-type-label">{typeLabel(ticket.type).toUpperCase()}</span>
          </div>
          <span className="detail-card-state" data-variant={stateClassFor(ticket)}>
            {ticket.state_name || "State"}
          </span>
          {showPriority ? <PriorityPill priority={ticket.priority} /> : null}
          {detach ? (
            <button type="button" className="card-detach-btn" data-variant="icon" aria-label={detach.label} title={detach.label} onClick={detach.onDetach}>
              <CloseIcon />
            </button>
          ) : null}
          {!detach && archive ? (
            <div className="card-archive-actions">
              <button type="button" className="card-archive-btn card-archive-btn--restore" aria-label="Restore to board" title="Restore to board" onClick={archive.onRestore}>
                <RestoreIcon />
              </button>
              <button type="button" className="card-archive-btn card-archive-btn--delete" aria-label="Delete permanently" title="Delete permanently" onClick={archive.onDelete}>
                <TrashIcon size={14} />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </article>
  );
}
