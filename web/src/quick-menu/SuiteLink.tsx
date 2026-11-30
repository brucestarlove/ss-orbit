// Quick menu: the way to Starscape Suite, in the title bar before the theme button, in every
// edition. From an Orbit on its own it opens Suite in a new tab. Inside the Suite it goes to the
// Suite's home: in this tab where the host names its home, and through the page that frames
// Orbit where there is one to ask.

import type { MouseEvent } from "react";
import { useMenu } from "./menu-context.ts";

const SUITE_URL = "https://suite.starscape.app";

export function SuiteLink() {
  const { adapter, close } = useMenu();
  const { home, viaHost } = adapter.suite ?? {};
  const href = home ?? SUITE_URL;
  const here = Boolean(home);
  const framed = window.parent !== window;
  // The host's home fills the window, never the frame Orbit sits in.
  const target = here ? (framed ? "_top" : undefined) : "_blank";
  const clicked = (event: MouseEvent): void => {
    if (framed && viaHost?.(href)) event.preventDefault();
    close({ returnFocus: false });
  };
  return (
    <a className="qm-suite-btn" href={href} target={target} rel={target === "_blank" ? "noopener noreferrer" : undefined} data-act="open-suite" data-fk="suite" onClick={clicked}>
      <svg className="qm-suite-star" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M12 2.5l2 7.5 7.5 2-7.5 2-2 7.5-2-7.5-7.5-2 7.5-2z" />
      </svg>
      <span className="qm-suite-word">Suite</span>
      {target === "_blank" ? <span className="qm-sr">, opens in a new tab</span> : null}
    </a>
  );
}
