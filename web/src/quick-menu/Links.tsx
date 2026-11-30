// Quick menu: the Related Links section. A row per link: its mark, its name,
// and its address under it; the whole row opens the address in a new tab.
// The links are the board's, given by the app (the adapter's `links`), and
// edited in Edit (./LinkEditor.tsx).

import { useBrandMarks } from "./brand-marks.ts";
import type { BrandMark } from "./brand-marks.ts";
import { boardColour } from "./colour.ts";
import { Icon } from "./icons.tsx";
import { addressWords, markOf } from "./links.ts";
import type { LinkMark as Mark } from "./links.ts";
import { useMenu } from "./menu-context.ts";
import type { MenuLink } from "./model.ts";
import { Empty, cssVars } from "./parts.tsx";

/** Nebula's glyph, a known site's own mark in the text's colour, or a planet whose colour comes from the address's host. */
function LinkMark({ mark, brand }: { mark: Mark; brand: BrandMark | null }) {
  if (mark.kind === "nebula") return <span className="qm-app-glyph" aria-hidden="true" />;
  return (
    <span className="qm-link-mark" aria-hidden="true">
      {brand ? (
        <svg className="qm-brand" viewBox="0 0 24 24" fill="currentColor" focusable="false">
          <path d={brand.path} />
        </svg>
      ) : (
        <span className="qm-planet" style={cssVars({ "--c": boardColour(mark.host) })} />
      )}
    </span>
  );
}

function LinkRow({ link, brandOf }: { link: MenuLink; brandOf: (url: string) => BrandMark | null }) {
  const { adapter, close } = useMenu();
  const mark = markOf(link.url, adapter.nebulaUrl);
  const brand = mark.kind === "planet" ? brandOf(link.url) : null;
  return (
    <li data-k={`link-${link.id}`} className="qm-link">
      <a
        className="qm-app-row"
        href={link.url}
        target="_blank"
        rel="noopener noreferrer"
        data-act="open-link"
        data-fk={`link-${link.id}`}
        data-brand={brand?.slug}
        onClick={() => close({ returnFocus: false })}
      >
        <LinkMark mark={mark} brand={brand} />
        <span className="qm-app-text">
          <span className="qm-app-title">{link.name}</span>
          <span className="qm-app-meta">{addressWords(link.url)}</span>
        </span>
        <Icon name="out" />
        <span className="qm-sr">, opens in a new tab</span>
      </a>
    </li>
  );
}

export function RelatedBody() {
  const { adapter } = useMenu();
  const links = adapter.links?.items ?? null;
  // The set of marks is fetched only when some link isn't Nebula's own.
  const brandOf = useBrandMarks(Boolean(links?.some((link) => markOf(link.url, adapter.nebulaUrl).kind === "planet")));
  if (!links) return <Empty key="empty-links-board" name="empty-links-board" words="Open a board to see its links." />;
  if (!links.length) return <Empty key="empty-links" name="empty-links" words="No links yet. Choose Edit, then the pencil on Related Links, to add one." />;
  return (
    <ul data-k="list-links" className="qm-links" role="list">
      {links.map((link) => (
        <LinkRow key={`link-${link.id}`} link={link} brandOf={brandOf} />
      ))}
    </ul>
  );
}
