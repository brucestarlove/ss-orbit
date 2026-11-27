/**
 * A colour per board, derived from its id, with no schema change. The web app
 * and the answers meant for other apps (search and notifications in the
 * Suite's shapes) read it from here, so a board wears one colour everywhere.
 *
 * Nebula's planet hues (ss-nebula src/files/palette.ts, PLANET_COLOURS at
 * 49c23b5), each moved to a mid tone that stands out 3:1 or more against the
 * card by day (#fffcf6) and by night (#16213e), so a planet reads in both
 * themes. When boards gain a stored colour, it wins.
 */

export const BOARD_COLOURS = Object.freeze([
  { name: "Periwinkle", value: "#6575e4" },
  { name: "Violet", value: "#8869e5" },
  { name: "Orchid", value: "#c83fdd" },
  { name: "Rose", value: "#dd3f92" },
  { name: "Coral", value: "#da512f" },
  { name: "Amber", value: "#9d791c" },
  { name: "Green", value: "#1b9146" },
  { name: "Teal", value: "#1d8e80" },
  { name: "Cyan", value: "#1c8b9d" },
  { name: "Blue", value: "#347fdb" },
  { name: "Silver", value: "#717e9f" }
] as const);

/** FNV-1a over the id: the same board always gets the same colour. */
export function boardColour(id: string | null | undefined): string {
  let hash = 0x811c9dc5;
  for (const ch of id ?? "") {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return BOARD_COLOURS[hash % BOARD_COLOURS.length]?.value ?? "#717e9f";
}
