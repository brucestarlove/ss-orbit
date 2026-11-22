// The rows under the top bar's search field: one board's hits, or every
// board's grouped under the board's name, each group ending in "N more on
// <board>" when the board has more. The field keeps focus; the arrows move a
// highlighted row (aria-activedescendant) and Enter chooses it.

import type { SearchHit } from "../../../src/core/search.ts";
import type { CrossBoardHit, SearchAllAnswer } from "../../../src/core/search-all.ts";
import { stateClassFor, ticketLabel } from "../lib/format.ts";

export type SearchResult = { scope: "board"; slug: string; hits: SearchHit[] } | { scope: "all"; answer: SearchAllAnswer };

/** What a row does when chosen. */
export type SearchChoice = { kind: "card"; slug: string; id: string } | { kind: "board"; slug: string };

interface Row {
  key: string;
  /** The row's id in the page, for aria-activedescendant. */
  domId: string;
  choice: SearchChoice;
  number?: number | string;
  title?: string;
  lane?: { state_name?: string | null; state_role?: string | null };
  more?: string;
}

type Part = { kind: "heading"; key: string; name: string } | { kind: "row"; row: Row };

export interface Flat {
  parts: Part[];
  rows: Row[];
  skipped: string[];
}

const cardRow = (slug: string, hit: SearchHit | CrossBoardHit, at: number): Row | null => {
  const id = hit.id ?? ("ticket_id" in hit ? hit.ticket_id : undefined);
  if (!id) return null;
  return { key: `${slug}:${id}`, domId: `searchRow${at}`, choice: { kind: "card", slug, id }, number: hit.number ?? "", title: hit.title, lane: hit };
};

/** The rows in the order the arrows walk them, with the headings between. */
export function flatten(result: SearchResult): Flat {
  const parts: Part[] = [];
  const rows: Row[] = [];
  const add = (row: Row | null): void => {
    if (!row) return;
    rows.push(row);
    parts.push({ kind: "row", row });
  };
  if (result.scope === "board") {
    for (const hit of result.hits) add(cardRow(result.slug, hit, rows.length));
    return { parts, rows, skipped: [] };
  }
  for (const group of result.answer.boards) {
    parts.push({ kind: "heading", key: `h:${group.id}`, name: group.name });
    for (const hit of group.hits) add(cardRow(group.slug, hit, rows.length));
    if (group.more > 0) {
      const count = `${group.more}${group.more_capped ? "+" : ""}`;
      add({ key: `more:${group.id}`, domId: `searchRow${rows.length}`, choice: { kind: "board", slug: group.slug }, more: `${count} more on ${group.name}` });
    }
  }
  return { parts, rows, skipped: result.answer.skipped.map((board) => board.name) };
}

function SearchRow({ row, active, onChoose }: { row: Row; active: boolean; onChoose: (choice: SearchChoice) => void }) {
  return (
    <div
      id={row.domId}
      role="option"
      aria-selected={active}
      className={row.more ? "search-hit search-hit-more" : "search-hit"}
      data-active={active ? "true" : undefined}
      data-ticket-id={row.choice.kind === "card" ? row.choice.id : undefined}
      // Pressing a row must not take focus from the field.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onChoose(row.choice)}
    >
      {row.more ? (
        <span className="search-hit-main">{row.more}</span>
      ) : (
        <>
          <span className="search-hit-main">
            <strong>{ticketLabel({ number: row.number ?? "" })}</strong>
            <span className="search-hit-title">{row.title}</span>
          </span>
          <span className="search-hit-state" data-variant={stateClassFor(row.lane)}>
            {row.lane?.state_name || "State"}
          </span>
        </>
      )}
    </div>
  );
}

export function SearchResults({ flat, active, empty, onChoose }: { flat: Flat; active: number; empty: string; onChoose: (choice: SearchChoice) => void }) {
  const activeId = active >= 0 ? flat.rows[active]?.key : undefined;
  return (
    <>
      {flat.parts.length === 0 ? <div className="search-hit">{empty}</div> : null}
      {flat.parts.map((part) =>
        part.kind === "heading" ? (
          <div key={part.key} role="presentation" className="search-group">
            {part.name}
          </div>
        ) : (
          <SearchRow key={part.row.key} row={part.row} active={part.row.key === activeId} onChoose={onChoose} />
        )
      )}
      {flat.skipped.length ? <div className="search-note">Could not search: {flat.skipped.join(", ")}</div> : null}
    </>
  );
}
