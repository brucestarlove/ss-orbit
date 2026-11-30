// The quick menu's icons: line drawings on a 24 px grid, drawn in the
// current colour by the stylesheet (.qm-i), hidden from screen readers.

const PATHS = {
  x: ["M6 6l12 12M18 6L6 18"],
  pin: ["M9 4h6l-1 6 4 4H6l4-4z", "M12 14v6"],
  out: ["M8 16L16 8M10 8h6v6"],
  up: ["M12 18V6M7 11l5-5 5 5"],
  down: ["M12 6v12M7 13l5 5 5-5"],
  left: ["M18 12H6M11 7l-5 5 5 5"],
  right: ["M6 12h12M13 7l5 5-5 5"],
  plus: ["M12 5v14M5 12h14"],
  caret: ["M7 10l5 5 5-5"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  pencil: ["M4 20l1-4L16 5l3 3L8 19z", "M14 7l3 3"]
} as const;

/** The grip's six dots. */
const GRIP = [9, 15].flatMap((cx) => [7, 12, 17].map((cy) => ({ cx, cy })));

export type IconName = keyof typeof PATHS | "grip";

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className={`qm-i qm-i--${name}`} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {name === "grip" ? GRIP.map(({ cx, cy }) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={1.4} />) : PATHS[name].map((d) => <path key={d} d={d} />)}
    </svg>
  );
}
