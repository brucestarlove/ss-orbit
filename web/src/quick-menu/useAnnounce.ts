// Quick menu: a polite live region, for what changed when nothing on screen
// says it (pinned, moved, dismissed). The words are set straight on the
// region, emptied first and filled a beat later, so the same words twice are
// still spoken twice.

import { useRef } from "react";
import type { RefObject } from "react";

export function useAnnounce(): { liveRef: RefObject<HTMLParagraphElement | null>; announce: (words: string) => void } {
  const liveRef = useRef<HTMLParagraphElement>(null);
  const announce = (words: string): void => {
    const live = liveRef.current;
    if (!live) return;
    live.textContent = "";
    setTimeout(() => {
      live.textContent = words;
    }, 30);
  };
  return { liveRef, announce };
}
