// Where the top bar's search looks, remembered in this browser: one board
// (the one in view) or every board. A browser that refuses storage still works;
// it just forgets the choice.

export type SearchScope = "board" | "all";

const KEY = "orbit:searchScope";

export function readSearchScope(): SearchScope {
  try {
    return localStorage.getItem(KEY) === "all" ? "all" : "board";
  } catch {
    return "board";
  }
}

export function saveSearchScope(scope: SearchScope): void {
  try {
    localStorage.setItem(KEY, scope);
  } catch {
    // The choice holds for this page only.
  }
}
