// A card that moved to another board, as the archive lists its forward: what
// it was, and a link to where it is now. A forward can't be restored or
// deleted: it keeps the old number taken and the old links working.

import type { MovedTo } from "../../../src/core/forwards.ts";
import { buildHash } from "../lib/routes.ts";

export function MovedCard({ ticket, to }: { ticket: { number: number; title: string }; to: MovedTo }) {
  const href = buildHash({ boardSlug: to.board_slug, view: "ticket", ticketId: to.ticket_id, tab: "" });
  return (
    <article className="card card--detail moved-card">
      <h3>{ticket.title}</h3>
      <p className="moved-card-line">
        <span className="ticket-number">#{ticket.number}</span> moved to <a href={href}>{`${to.board_slug}#${to.number}`}</a>
      </p>
    </article>
  );
}
