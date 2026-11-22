// Topbar search: as someone types (after 220 ms, from two letters), the cards
// that match, under the field; on one board or on every board (a switch at the
// field's end, remembered in this browser). The arrows walk the rows, Enter
// opens the one highlighted (the first when none is), Escape closes. A click
// whose press began outside closes the results.

import { useEffect, useRef, useState } from "react";
import { useBoard, useCurrentBoard, useOrbit } from "../orbit/context.tsx";
import { useOutsideClick } from "../ui/outside.ts";
import { flatten, SearchResults } from "./SearchResults.tsx";
import type { SearchChoice, SearchResult } from "./SearchResults.tsx";
import { readSearchScope, saveSearchScope } from "./search-scope.ts";
import type { SearchScope } from "./search-scope.ts";

export function Search() {
  const app = useOrbit();
  const board = useCurrentBoard();
  const boardCount = useBoard((s) => s.data?.boards.length ?? 0);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [scope, setScope] = useState<SearchScope>(readSearchScope);
  // The board a "more on" row sent the person to, searched at once while it loads.
  const [pinned, setPinned] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const asked = useRef(0);

  const several = boardCount > 1;
  const everywhere = several && scope === "all";
  const slug = board?.slug;
  const target = pinned ?? slug;

  useEffect(() => {
    const q = query.trim();
    const timer = setTimeout(
      () => {
        const ask = ++asked.current;
        if (q.length < 2 || !target) {
          setResult(null);
          return;
        }
        const request: Promise<SearchResult> = everywhere
          ? app.client.searchAll({ q, current: slug }).then((answer) => ({ scope: "all", answer }))
          : app.client.search({ board: target }, { q }).then((answer) => ({ scope: "board", slug: target, hits: answer.results }));
        app.call(() => request).then(
          (found) => {
            if (ask !== asked.current) return;
            setResult(found);
            setActive(-1);
          },
          () => undefined
        );
      },
      pinned ? 0 : 220
    );
    return () => clearTimeout(timer);
  }, [app, query, everywhere, target, slug, pinned]);

  // A new set of results starts at its top.
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [result]);

  useEffect(() => {
    if (active >= 0) document.getElementById(`searchRow${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const close = (): void => {
    asked.current += 1;
    setResult(null);
    setActive(-1);
  };

  useOutsideClick((node) => Boolean(node && root.current?.contains(node)), close, result !== null);

  const flat = result ? flatten(result) : null;

  const choose = (choice: SearchChoice): void => {
    app.closePopover("create");
    if (choice.kind === "card") {
      close();
      void app.navigate({ view: "ticket", boardSlug: choice.slug, ticketId: choice.id });
      return;
    }
    // The same words, searched on that board.
    setScope("board");
    setPinned(choice.slug);
    setResult(null);
    setActive(-1);
    void app
      .navigate({ boardSlug: choice.slug })
      .catch(() => undefined)
      .then(() => setPinned(null));
    field.current?.focus();
  };

  const toggle = (): void => {
    const next: SearchScope = everywhere ? "board" : "all";
    setScope(next);
    saveSearchScope(next);
    setPinned(null);
  };

  const onKey = (event: React.KeyboardEvent): void => {
    const count = flat?.rows.length ?? 0;
    if (event.key === "Escape") {
      if (result === null) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && count) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((at) => (at < 0 ? (step > 0 ? 0 : count - 1) : (at + step + count) % count));
    } else if (event.key === "Enter" && flat && count && event.target === field.current) {
      event.preventDefault();
      const row = flat.rows[active >= 0 ? active : 0];
      if (row) choose(row.choice);
    }
  };

  return (
    <div className={several ? "topbar-search has-scope" : "topbar-search"} id="topbarSearch" ref={root} onKeyDown={onKey}>
      <input
        id="searchInput"
        ref={field}
        placeholder="Search tickets, comments, decisions..."
        autoComplete="off"
        value={query}
        aria-controls="searchResults"
        aria-activedescendant={active >= 0 ? `searchRow${active}` : undefined}
        onChange={(event) => {
          setPinned(null);
          setQuery(event.currentTarget.value);
        }}
      />
      {several ? (
        <button type="button" className="search-scope" data-variant="ghost" aria-label={everywhere ? "Searching all boards. Press to search this board only." : "Searching this board. Press to search all boards."} onClick={toggle}>
          {everywhere ? "All boards" : "This board"}
        </button>
      ) : null}
      <div id="searchResults" ref={list} className="search-results" role="listbox" aria-label="Search results" hidden={result === null}>
        {flat ? <SearchResults flat={flat} active={active} empty={result?.scope === "all" ? "No results on any board" : "No results"} onChoose={choose} /> : null}
      </div>
    </div>
  );
}
