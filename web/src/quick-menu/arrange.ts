// Quick menu: Edit's changes to the arrangement, as plain list changes. The
// arrows move a section one step, a drag drops it where the marker showed,
// and the switch shows or hides it. Each returns a new list; a move that
// can't happen returns the list it was given.

import type { Section, SectionId } from "./config.ts";
import type { DropTarget } from "./dom.ts";

export type Direction = "up" | "down" | "left" | "right";

/** `list` with `moved` placed after the last section of its column (or at the end). */
function placeAtEnd(list: Section[], moved: Section): Section[] {
  const out = [...list];
  const inCol = out.filter((x) => x.column === moved.column);
  const last = inCol.at(-1);
  out.splice(last ? out.indexOf(last) + 1 : out.length, 0, moved);
  return out;
}

/** Up or down within its column, or left or right to the end of the column beside. */
export function moveSection(list: Section[], id: SectionId, dir: Direction): Section[] {
  const x = list.find((o) => o.id === id);
  if (!x) return list;
  if (dir === "left" || dir === "right") {
    const column = x.column + (dir === "left" ? -1 : 1);
    if (column !== 1 && column !== 2 && column !== 3) return list;
    return placeAtEnd(
      list.filter((o) => o !== x),
      { ...x, column }
    );
  }
  const peers = list.filter((o) => o.column === x.column);
  const other = peers[peers.indexOf(x) + (dir === "up" ? -1 : 1)];
  if (!other) return list;
  const out = [...list];
  const a = out.indexOf(x);
  const b = out.indexOf(other);
  out[a] = other;
  out[b] = x;
  return out;
}

/** Into the drop target's column, before the section it names (or at the column's end). */
export function dropSection(list: Section[], id: SectionId, target: DropTarget): Section[] {
  const x = list.find((o) => o.id === id);
  if (!x) return list;
  const rest = list.filter((o) => o !== x);
  const moved: Section = { ...x, column: target.col };
  const at = target.before ? rest.findIndex((o) => o.id === target.before) : -1;
  if (at < 0) return placeAtEnd(rest, moved);
  rest.splice(at, 0, moved);
  return rest;
}

export function setVisible(list: Section[], id: SectionId, visible: boolean): Section[] {
  return list.map((x) => (x.id === id ? { ...x, visible } : x));
}
