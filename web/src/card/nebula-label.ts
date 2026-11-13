// The words a card shows for its Nebula link. Whether a link is kept at all
// is the core's rule (parseNebulaUrl in src/core/nebula-link.ts); this only
// names where a kept link goes.

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Nebula's addresses are `/p/<project>/<path>` (also under `/app`), so the
 * last two parts of the path name the file and its folder ("Guides /
 * Observing plan.md"); a project alone, or any other address, shows where it
 * goes.
 */
export function nebulaLinkLabel(href: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const at = segments[0] === "p" ? 0 : segments[0] === "app" && segments[1] === "p" ? 1 : -1;
  if (at !== -1 && segments.length > at + 1) {
    const parts = segments.slice(at + 2).map(decoded);
    return parts.length ? parts.slice(-2).join(" / ") : "A Nebula project";
  }
  const last = segments.length ? decoded(segments[segments.length - 1] ?? "") : "";
  return last ? `${url.host} / ${last}` : url.host;
}
