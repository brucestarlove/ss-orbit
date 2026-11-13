// Quick menu: small pieces every part uses. Its buttons opt out of the house
// button's look; an empty section says what will appear there.

import type { CSSProperties } from "react";

/** A button that opts out of the house button's primary look and its arc ring. */
export const QM = { type: "button", "data-variant": "qm", "data-no-arc": "" } as const;

/** Custom properties for a style attribute (a board's colour, the column count). */
export const cssVars = (vars: Record<string, string>): CSSProperties => vars;

export function Empty({ name, words }: { name: string; words: string }) {
  return (
    <p data-k={name} className="qm-empty">
      {words}
    </p>
  );
}
