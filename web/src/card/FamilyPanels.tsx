// A card's family on its drawer: an epic's features (and a field that pulls
// one in), a card's epic (or a field that sets one), and its related cards
// (and a field that links another). Each field is typed or picked from the
// board's cards, and the related field also takes another board's card as
// "slug#n"; the list of cards opens each one.

import { useRef, useState } from "react";
import type { SubmitEvent } from "react";
import { canonicalTicketType } from "../lib/format.ts";
import { useBoardTickets, useOrbit } from "../orbit/context.tsx";
import type { Ticket } from "../orbit/stores.ts";
import { DetailCard } from "../ui/DetailCard.tsx";
import type { DetailCardTicket } from "../ui/DetailCard.tsx";
import { CloseIcon } from "../ui/icons.tsx";
import { SectionPanel } from "../ui/Panel.tsx";
import { toast } from "../ui/toast.ts";
import { TicketTypeahead, resolveTicketFromLabel } from "../ui/Typeahead.tsx";
import type { CardActions, CardTicket, CrossRow, RelationRow } from "./detail.ts";

/** A pick field's text, its input, and its Clear button's work. */
function usePickField() {
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const clear = (): void => {
    setValue("");
    input.current?.focus();
  };
  return { value, setValue, input, clear };
}

/** The card a pick field names, among the board's other cards; a warning when it names none. */
function pickedTicket(label: string, tickets: readonly Ticket[], selfId: string, unknown: string): Ticket | null {
  const target = resolveTicketFromLabel(label, tickets.filter((t) => t.id !== selfId));
  if (!target) toast.warning(unknown);
  return target ?? null;
}

interface GridItem {
  key: string;
  card: DetailCardTicket;
  eyebrow?: string;
  detach: { label: "Remove from epic" | "Remove parent epic" | "Remove relation"; onDetach: () => void };
  /** Opens the card somewhere other than this board (another board's card). */
  onOpen?: () => void;
}

function CardGrid({ items, single: one }: { items: GridItem[]; single?: boolean }) {
  const single = one ?? false;
  const app = useOrbit();
  if (!items.length) return null;
  return (
    <div className={single ? "detail-card-grid detail-card-grid--single" : "detail-card-grid"}>
      {items.map((item) => (
        <DetailCard key={item.key} ticket={item.card} eyebrow={item.eyebrow} detach={item.detach} onOpen={item.onOpen ?? (() => void app.openTicket(item.card.id))} />
      ))}
    </div>
  );
}

/** An epic's features, and the field that pulls a card in (setting that card's epic to this one). */
export function EpicChildrenPanel({ ticket, cards, refresh }: { ticket: CardTicket; cards: DetailCardTicket[]; refresh: CardActions["refresh"] }) {
  const app = useOrbit();
  const tickets = useBoardTickets();
  const field = usePickField();
  // Any card but an epic that isn't already in this one; a card in another epic moves here.
  const candidates = tickets.filter((t) => t.id !== ticket.id && canonicalTicketType(t.type) !== "epic" && t.parent_ticket_id !== ticket.id);

  const setParent = async (childId: string, parentId: string | null): Promise<boolean> => {
    try {
      const view = await app.call(() => app.client.tickets.update(childId, { parent_ticket_id: parentId }, app.hint()));
      app.upsertTicket(view);
      refresh();
      return true;
    } catch {
      return false;
    }
  };

  const submit = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!field.value.trim()) return;
    const target = pickedTicket(field.value, tickets, ticket.id, "Pick a ticket from the suggestions");
    if (!target) return;
    if (canonicalTicketType(target.type) === "epic") {
      toast.warning("Epics can't be nested inside an epic");
      return;
    }
    if (!(await setParent(target.id, ticket.id))) return;
    field.setValue("");
    toast.success("Feature added to epic");
  };

  return (
    <SectionPanel section="epic-children" title="Features inside this Epic">
      <div className="settings-row">
        <CardGrid
          items={cards.map((card) => ({
            key: card.id,
            card,
            detach: { label: "Remove from epic", onDetach: () => void setParent(card.id, null).then((done) => (done ? toast.success("Removed from epic") : undefined)) }
          }))}
        />
        <form id="epicChildForm" className={`related-add-row epic-child-form${field.value ? " has-value" : ""}`} onSubmit={(event) => void submit(event)}>
          <div className="related-add-input-wrap">
            <TicketTypeahead
              inputRef={field.input}
              name="target"
              className="related-add-input meta-inline-input"
              placeholder="Add feature to epic…"
              aria-label="Add feature to epic"
              autoComplete="off"
              value={field.value}
              onChange={field.setValue}
              items={candidates}
            />
            <button type="button" className="related-add-clear" data-epic-child-clear="" aria-label="Clear" tabIndex={-1} onClick={field.clear}>
              <CloseIcon />
            </button>
          </div>
          <button type="submit" className="meta-add-btn detail-action-btn" data-variant="ghost">
            Add
          </button>
        </form>
      </div>
    </SectionPanel>
  );
}

/** A card's epic, with a button that removes it; or, with none, the field that sets one. */
export function ParentEpicPanel({ ticket, parent, refresh }: { ticket: CardTicket; parent: DetailCardTicket | null; refresh: CardActions["refresh"] }) {
  const app = useOrbit();
  const tickets = useBoardTickets();
  const field = usePickField();
  const candidates = tickets.filter((t) => t.type === "epic" && t.id !== ticket.id);

  const setParent = async (parentId: string | null): Promise<boolean> => {
    try {
      const view = await app.call(() => app.client.tickets.update(ticket.id, { parent_ticket_id: parentId }, app.hint()));
      app.upsertTicket(view);
      refresh();
      return true;
    } catch {
      return false;
    }
  };

  const submit = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!field.value.trim()) return;
    const target = pickedTicket(field.value, tickets, ticket.id, "Pick an epic from the suggestions");
    if (!target) return;
    if (canonicalTicketType(target.type) !== "epic") {
      toast.warning("Parent must be an epic");
      return;
    }
    if (!(await setParent(target.id))) return;
    field.setValue("");
    toast.success("Parent epic set");
  };

  return (
    <SectionPanel section="epic" title="Epic">
      <div className="settings-row">
        {parent ? (
          <CardGrid
            single
            items={[
              {
                key: parent.id,
                card: parent,
                detach: { label: "Remove parent epic", onDetach: () => void setParent(null).then((done) => (done ? toast.success("Parent epic removed") : undefined)) }
              }
            ]}
          />
        ) : (
          <form id="parentEpicForm" className={`related-add-row parent-epic-form${field.value ? " has-value" : ""}`} onSubmit={(event) => void submit(event)}>
            <div className="related-add-input-wrap">
              <TicketTypeahead
                inputRef={field.input}
                name="target"
                className="related-add-input meta-inline-input"
                placeholder="Set parent epic…"
                aria-label="Set parent epic"
                autoComplete="off"
                value={field.value}
                onChange={field.setValue}
                items={candidates}
              />
              <button type="button" className="related-add-clear" data-parent-epic-clear="" aria-label="Clear" tabIndex={-1} onClick={field.clear}>
                <CloseIcon />
              </button>
            </div>
            <button type="submit" className="meta-add-btn detail-action-btn" data-variant="ghost">
              Set
            </button>
          </form>
        )}
      </div>
    </SectionPanel>
  );
}

const RELATION_TYPES = [
  { value: "relates_to", label: "relates to" },
  { value: "blocks", label: "blocks" },
  { value: "blocked_by", label: "blocked by" }
] as const;

/** What a link across boards says, from this card's side. */
function crossEyebrow(link: CrossRow): string {
  const verb = link.type === "relates_to" ? "relates to" : link.direction === "incoming" ? "blocks" : link.blocking ? "blocked by" : "was blocked by";
  return `${verb} · ${link.board_slug}`;
}

/** Another board's card a related field names as "slug#n", or null when it names this board's. */
function otherBoardRef(value: string, boardSlug: string): { board: string; number: number } | null {
  const match = /^\s*([a-z0-9][a-z0-9-]*)\s*#\s*(\d+)\s*$/i.exec(value);
  if (!match?.[1] || !match[2] || match[1].toLowerCase() === boardSlug.toLowerCase()) return null;
  return { board: match[1].toLowerCase(), number: Number(match[2]) };
}

/** A card's relations, each removable, and the field that links another card. */
export function RelatedPanel({ ticket, relations, crossBoard, refresh }: { ticket: CardTicket; relations: RelationRow[]; crossBoard: CrossRow[]; refresh: CardActions["refresh"] }) {
  const app = useOrbit();
  const tickets = useBoardTickets();
  const field = usePickField();
  const [kind, setKind] = useState<string>("relates_to");
  // Any card but this one, those it's already linked to, its epic and its features.
  const linked = new Set(relations.map((r) => r.other_ticket.id));
  if (ticket.parent_ticket_id) linked.add(ticket.parent_ticket_id);
  for (const t of tickets) if (t.parent_ticket_id === ticket.id) linked.add(t.id);
  const candidates = tickets.filter((t) => t.id !== ticket.id && !linked.has(t.id));

  const submit = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!field.value.trim()) return;
    const elsewhere = otherBoardRef(field.value, ticket.board_slug);
    try {
      if (elsewhere) {
        // Another board's card, by its board and number: blocks, is blocked by, or relates to this one.
        const other = await app.call(() => app.client.tickets.lookup({ board: elsewhere.board }, { number: elsewhere.number }));
        await app.call(() => app.client.relations.create({ source_ticket_id: ticket.id, target_ticket_id: other.ticket.id, target_board: elsewhere.board, type: kind, ...app.hint() }));
      } else {
        const target = pickedTicket(field.value, tickets, ticket.id, "Pick a ticket from the suggestions, or name another board's as board#3");
        if (!target) return;
        await app.call(() => app.client.relations.create({ source_ticket_id: ticket.id, target_ticket_id: target.id, type: kind, ...app.hint() }));
      }
    } catch {
      return;
    }
    field.setValue("");
    setKind("relates_to");
    refresh();
  };

  // A cross-board link is removed through the board it lives on (`holder`), never by its id alone.
  const detach = async (relationId: string, holder?: string): Promise<void> => {
    try {
      await app.call(() => app.client.relations.remove(relationId, holder ? { board_id: holder } : app.hint()));
    } catch {
      return;
    }
    refresh();
    toast.success("Relation removed");
  };

  return (
    <SectionPanel section="related" title="Related">
      <div className="settings-row">
        <CardGrid
          items={relations.map((relation) => ({
            key: relation.id,
            card: relation.other_ticket,
            eyebrow: `${relation.type.replace(/_/g, " ")} ${relation.direction === "incoming" ? "from" : "to"}`,
            detach: { label: "Remove relation", onDetach: () => void detach(relation.id) }
          }))}
        />
        {crossBoard.length ? (
          <CardGrid
            items={crossBoard.map((link) => ({
              key: `${link.holder_board_id}:${link.id}`,
              card: link.other_ticket,
              eyebrow: crossEyebrow(link),
              onOpen: () => void app.navigate({ boardSlug: link.board_slug, view: "ticket", ticketId: link.other_ticket.id }),
              detach: { label: "Remove relation", onDetach: () => void detach(link.id, link.holder_board_id) }
            }))}
          />
        ) : null}
        <form id="relatedAddForm" className={`related-add-row${field.value ? " has-value" : ""}`} onSubmit={(event) => void submit(event)}>
          <div className="related-add-input-wrap">
            <TicketTypeahead
              inputRef={field.input}
              name="target"
              className="related-add-input meta-inline-input"
              placeholder="Add related ticket, or board#3…"
              aria-label="Add related ticket"
              autoComplete="off"
              value={field.value}
              onChange={field.setValue}
              items={candidates}
            />
            <button type="button" className="related-add-clear" data-related-clear="" aria-label="Clear" tabIndex={-1} onClick={field.clear}>
              <CloseIcon />
            </button>
          </div>
          <select name="type" className="related-add-type meta-inline" aria-label="Relation type" value={kind} onChange={(event) => setKind(event.currentTarget.value)}>
            {RELATION_TYPES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <button type="submit" className="meta-add-btn detail-action-btn" data-variant="ghost">
            Add
          </button>
        </form>
      </div>
    </SectionPanel>
  );
}
