// Settings > Card Archive: the board's archived cards, each with Restore (back
// on the board) and Delete permanently (after a confirm). The list is read
// when the tab opens and again whenever the board is read, so a card an agent
// archives shows up here.

import { useEffect, useState } from "react";
import type { MovedTo } from "../../../src/core/forwards.ts";
import type { TicketView } from "../../../src/core/views.ts";
import { MovedCard } from "../card/MovedCard.tsx";
import { useBoard, useOrbit } from "../orbit/context.tsx";
import { DetailCard } from "../ui/DetailCard.tsx";
import { toast } from "../ui/toast.ts";
import { Section } from "./parts.tsx";

type Archive = { status: "loading" } | { status: "loaded"; tickets: (TicketView & { moved_to?: MovedTo })[] } | { status: "failed"; message: string };

export function ArchiveTab() {
  const app = useOrbit();
  const boardId = useBoard((s) => s.boardId);
  const data = useBoard((s) => s.data);
  const [archive, setArchive] = useState<Archive>({ status: "loading" });
  // Bumped to read the list again after a restore or delete.
  const [reads, setReads] = useState(0);

  useEffect(() => {
    if (!boardId) return;
    let live = true;
    app.client.boards.archive(boardId).then(
      (result) => {
        if (live) setArchive({ status: "loaded", tickets: result.tickets });
      },
      (error: unknown) => {
        if (live) setArchive({ status: "failed", message: error instanceof Error && error.message ? error.message : "unknown error" });
      }
    );
    return () => {
      live = false;
    };
  }, [app, boardId, data, reads]);

  const restore = (ticket: TicketView): void => {
    void (async () => {
      await app.call(() => app.client.tickets.restore(ticket.id, app.hint()));
      toast.success(`Restored: ${ticket.title || "card"}`);
      // The board read again reads the list again too.
      await app.load();
    })().catch(() => undefined);
  };

  const remove = (ticket: TicketView): void => {
    const title = ticket.title || "card";
    if (!confirm(`Permanently delete "${title}"? This cannot be undone.`)) return;
    void (async () => {
      await app.call(() => app.client.tickets.remove(ticket.id, app.hint()));
      toast.removed(`Deleted: ${title}`);
      setReads((n) => n + 1);
    })().catch(() => undefined);
  };

  return (
    <div className="settings-sheet">
      <Section id="archivedCards" label="Archived cards" lead="Archived cards are hidden from the board, search, and agents taking work. Restore puts a card back on the board; delete removes it for good.">
        <div id="archiveList">
          {archive.status === "loading" ? <p className="sheet-note">Loading…</p> : null}
          {archive.status === "failed" ? <p className="sheet-note">Could not load archive: {archive.message}</p> : null}
          {archive.status === "loaded" && archive.tickets.length === 0 ? <p className="sheet-note">No archived cards yet. To archive one, press the trash icon at the top of its card.</p> : null}
          {archive.status === "loaded" && archive.tickets.length > 0 ? (
            <div className="detail-card-grid">
              {archive.tickets.map((ticket) =>
                // A card moved to another board: its forward links there, with nothing to restore or delete.
                ticket.moved_to ? <MovedCard key={ticket.id} ticket={ticket} to={ticket.moved_to} /> : <DetailCard key={ticket.id} ticket={ticket} archive={{ onRestore: () => restore(ticket), onDelete: () => remove(ticket) }} />
              )}
            </div>
          ) : null}
        </div>
      </Section>
    </div>
  );
}
