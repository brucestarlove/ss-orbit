// Topbar search: as someone types (after 220 ms, from two letters), the
// board's cards that match, under the field; choosing one opens it. A click
// whose press began outside closes the results.

import { useEffect, useRef, useState } from "react";
import type { SearchHit } from "../../../src/core/search.ts";
import { stateClassFor, ticketLabel } from "../lib/format.ts";
import { useCurrentBoard, useOrbit } from "../orbit/context.tsx";
import { useOutsideClick } from "../ui/outside.ts";

export function Search() {
  const app = useOrbit();
  const board = useCurrentBoard();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const asked = useRef(0);

  useEffect(() => {
    const q = query.trim();
    const slug = board?.slug;
    const timer = setTimeout(() => {
      const ask = ++asked.current;
      if (q.length < 2 || !slug) {
        setHits(null);
        return;
      }
      app.call(() => app.client.search({ board: slug }, { q })).then(
        (answer) => {
          if (ask === asked.current) setHits(answer.results);
        },
        () => undefined
      );
    }, 220);
    return () => clearTimeout(timer);
  }, [app, query, board?.slug]);

  useOutsideClick((target) => Boolean(target && root.current?.contains(target)), () => setHits(null), hits !== null);

  const open = (hit: SearchHit): void => {
    const id = hit.id ?? hit.ticket_id;
    if (!id) return;
    app.closePopover("create");
    setHits(null);
    void app.openTicket(id);
  };

  return (
    <div className="topbar-search" id="topbarSearch" ref={root}>
      <input id="searchInput" placeholder="Search tickets, comments, decisions..." autoComplete="off" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
      <div id="searchResults" className="search-results" hidden={hits === null}>
        {hits?.length === 0 ? <div className="search-hit">No results</div> : null}
        {hits?.map((hit) => (
          <div
            key={hit.id ?? hit.ticket_id}
            className="search-hit"
            data-ticket-id={hit.id ?? hit.ticket_id}
            role="button"
            tabIndex={0}
            onClick={() => open(hit)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                open(hit);
              }
            }}
          >
            <span className="search-hit-main">
              <strong>{ticketLabel({ number: hit.number ?? "" })}</strong>
              <span className="search-hit-title">{hit.title}</span>
            </span>
            <span className="search-hit-state" data-variant={stateClassFor(hit)}>
              {hit.state_name || "State"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
