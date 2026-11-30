// Quick menu: the marks of known sites (GitHub, X and the rest), from the one
// set every Starscape app shares (@starlove/ui/brands). The set is some 17 KB,
// so it loads only once a menu shows a link that could wear one, as a chunk of
// its own; until it arrives a link wears its planet. Nothing here asks a
// link's site for anything: the brand is read from the address alone.

import { useEffect, useSyncExternalStore } from "react";

type Brands = typeof import("@starlove/ui/brands");

let brands: Brands | null = null;
let asked = false;
const listeners = new Set<() => void>();

function load(): void {
  if (asked) return;
  asked = true;
  import("@starlove/ui/brands").then(
    (module) => {
      brands = module;
      for (const listener of listeners) listener();
    },
    () => {
      // Offline before the chunk was ever fetched: the planets stay, and the next page load asks again.
    }
  );
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** A known site's mark: its slug and its path on a 24 px grid. */
export interface BrandMark {
  slug: string;
  path: string;
}

/** Finds the mark for an address, or null (an unknown site, or the set hasn't arrived). `wanted` is false while no link could wear one, and the set stays unfetched. */
export function useBrandMarks(wanted: boolean): (url: string) => BrandMark | null {
  const loaded = useSyncExternalStore(subscribe, () => brands);
  useEffect(() => {
    if (wanted) load();
  }, [wanted]);
  return (url) => {
    const slug = loaded?.brandForUrl(url) ?? null;
    if (!slug || !loaded) return null;
    const found = (loaded.BRANDS as Record<string, { path: string } | undefined>)[slug];
    return found ? { slug, path: found.path } : null;
  };
}
