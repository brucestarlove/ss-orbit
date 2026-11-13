// A text field with a styled list of suggestions under it, in place of a
// <datalist> (which browsers draw in their own popup). The list reuses the
// topbar search's look. Choosing a row only fills the field: the form around
// it still owns what happens (its Add or Set button, its Enter), so a field
// works the same with or without it.
//
// The list lives in the page's body, fixed under the field, so a panel's
// `overflow: hidden` can't clip it; it follows the field on scroll and resize.
//
// TicketTypeahead is the one for picking a card: rows show its number, title,
// type and lane, and choosing one writes "#12: Title", which
// resolveTicketFromLabel reads back.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { InputHTMLAttributes, KeyboardEvent, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { canonicalTicketType, stateClassFor, ticketLabel, typeLabel } from "../lib/format.ts";

type InputAttributes = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "onFocus" | "onBlur" | "onSelect" | "type" | "children">;

export interface TypeaheadProps<T> extends InputAttributes {
  /** The field's text (controlled). */
  value: string;
  /** Told the new text on each keystroke, and a chosen row's text (valueOf) before onSelect. */
  onChange: (value: string) => void;
  /** The candidates; the list shows those that match what's typed, all of them (up to maxItems) when nothing is. */
  items: readonly T[];
  /** Whether a candidate matches the typed text, trimmed and lowercased. */
  match: (item: T, query: string) => boolean;
  /** What a row shows, inside its .search-hit. */
  renderItem: (item: T) => ReactNode;
  /** The text a chosen row writes into the field. */
  valueOf: (item: T) => string;
  /** A candidate's stable key. */
  keyOf: (item: T) => string;
  /** Told the chosen candidate, after onChange. */
  onSelect?: (item: T) => void;
  /** Shown when typed text matches nothing. */
  emptyText?: string;
  /** The list opens once this many characters are typed. */
  minChars?: number;
  maxItems?: number;
  /** The input, for a host that moves focus to it (a Clear button). */
  inputRef?: RefObject<HTMLInputElement | null>;
}

/**
 * The field and its list. Other input attributes (className, name,
 * placeholder, aria-label, data-*) go on the input. `onKeyDown` is the
 * host's: it runs for every key the list didn't take (Enter with no row
 * highlighted reaches it, so a form can add what was typed).
 */
export function Typeahead<T>({
  value,
  onChange,
  items,
  match,
  renderItem,
  valueOf,
  keyOf,
  onSelect,
  emptyText: empty,
  minChars: min,
  maxItems: most,
  inputRef,
  onKeyDown,
  ...input
}: TypeaheadProps<T>) {
  // Defaults go in the body: the React Compiler skips a component with defaults in its parameters.
  const emptyText = empty ?? "No matches";
  const minChars = min ?? 0;
  const maxItems = most ?? 8;
  const own = useRef<HTMLInputElement>(null);
  const field = inputRef ?? own;
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const query = value.trim().toLowerCase();
  const long = query.length >= minChars;
  const visible = open && long ? (query ? items.filter((item) => match(item, query)) : items).slice(0, maxItems) : [];
  // An empty field with nothing to suggest shows nothing; typed text that matches nothing says so.
  const shown = open && long && (visible.length > 0 || query !== "");
  const current = active < visible.length ? active : -1;

  useLayoutEffect(() => {
    if (!shown) return;
    const place = (): void => {
      const el = list.current;
      const anchor = field.current;
      if (!el || !anchor) return;
      const r = anchor.getBoundingClientRect();
      el.style.left = `${r.left}px`;
      el.style.width = `${r.width}px`;
      el.style.top = `${r.bottom + 4}px`;
    };
    place();
    addEventListener("scroll", place, true);
    addEventListener("resize", place);
    return () => {
      removeEventListener("scroll", place, true);
      removeEventListener("resize", place);
    };
  }, [shown, field]);

  useLayoutEffect(() => {
    if (current < 0) return;
    list.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  useEffect(() => {
    const timer = blurTimer;
    return () => clearTimeout(timer.current);
  }, []);

  const close = (): void => {
    setOpen(false);
    setActive(-1);
  };

  const choose = (item: T): void => {
    clearTimeout(blurTimer.current);
    onChange(valueOf(item));
    close();
    field.current?.focus();
    onSelect?.(item);
  };

  const keyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (shown) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const count = visible.length;
        if (!count) return;
        const next = current + (event.key === "ArrowDown" ? 1 : -1);
        setActive(((next % count) + count) % count);
        return;
      }
      const item = current >= 0 ? visible[current] : undefined;
      if (event.key === "Enter" && item !== undefined) {
        // A highlighted row takes Enter, so the form doesn't also add the half-typed text.
        event.preventDefault();
        choose(item);
        return;
      }
      if (event.key === "Escape") {
        // Escape closes the list only, not the drawer around it.
        event.stopPropagation();
        close();
        return;
      }
    }
    onKeyDown?.(event);
  };

  return (
    <>
      <input
        {...input}
        ref={field}
        type="text"
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => {
          clearTimeout(blurTimer.current);
          setOpen(true);
          setActive(-1);
        }}
        onBlur={() => {
          blurTimer.current = setTimeout(close, 120);
        }}
        onKeyDown={keyDown}
      />
      {shown
        ? createPortal(
            <div ref={list} className="search-results typeahead-results" role="listbox" aria-label="Suggestions">
              {visible.length ? (
                visible.map((item, i) => (
                  <div
                    key={keyOf(item)}
                    className={`search-hit${i === current ? " is-active" : ""}`}
                    role="option"
                    aria-selected={i === current}
                    data-index={i}
                    // A press, not a click: it comes before the field's blur, which would close the list.
                    onMouseDown={(event) => {
                      event.preventDefault();
                      choose(item);
                    }}
                  >
                    {renderItem(item)}
                  </div>
                ))
              ) : (
                <div className="search-hit typeahead-empty">{emptyText}</div>
              )}
            </div>,
            document.body
          )
        : null}
    </>
  );
}

/** A card as the ticket typeahead shows it. */
export interface TypeaheadTicket {
  id: string;
  number: number;
  title: string;
  type: string;
  state_name?: string | null;
  state_role?: string | null;
}

/** The text a chosen card writes into the field, which resolveTicketFromLabel reads back. */
export function ticketCanonicalLabel(ticket: { number: number; title: string }): string {
  return `#${ticket.number}: ${ticket.title}`;
}

/** A card matches by its number ("12", "#12") or a piece of its title. `query` is lowercased. */
export function ticketMatchesQuery(ticket: { number: number; title: string }, query: string): boolean {
  const q = query.replace(/^#/, "");
  return String(ticket.number).startsWith(q) || ticket.title.toLowerCase().includes(query);
}

/** The card a field's text names: "#12", "12 anything", or a chosen row's "#12: Title". */
export function resolveTicketFromLabel<T extends { id: string; number: number; title: string }>(label: string, tickets: readonly T[]): T | undefined {
  const trimmed = label.trim();
  const match = /^#?(\d+)\b/.exec(trimmed);
  if (match) {
    const n = Number(match[1]);
    const hit = tickets.find((t) => t.number === n);
    if (hit) return hit;
  }
  return tickets.find((t) => ticketCanonicalLabel(t) === trimmed);
}

/** A card's row: bold number, title, then its type and lane, as the topbar search shows them. */
export function TicketHitRow({ ticket }: { ticket: TypeaheadTicket }) {
  const type = canonicalTicketType(ticket.type);
  return (
    <>
      <span className="search-hit-main">
        <strong>{ticketLabel(ticket)}</strong>
        <span className="search-hit-title">{ticket.title}</span>
      </span>
      <span className={`search-hit-type type-pill-${type}`}>{typeLabel(ticket.type)}</span>
      <span className="search-hit-state" data-variant={stateClassFor(ticket)}>
        {ticket.state_name || "State"}
      </span>
    </>
  );
}

/** The typeahead for picking a card from `items`. */
export function TicketTypeahead<T extends TypeaheadTicket>(props: Omit<TypeaheadProps<T>, "match" | "renderItem" | "valueOf" | "keyOf" | "emptyText">) {
  return (
    <Typeahead<T>
      {...props}
      match={ticketMatchesQuery}
      renderItem={(ticket) => <TicketHitRow ticket={ticket} />}
      valueOf={ticketCanonicalLabel}
      keyOf={(ticket) => ticket.id}
      emptyText="No matching tickets"
    />
  );
}
