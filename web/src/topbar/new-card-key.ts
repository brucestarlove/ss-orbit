// N makes a card from anywhere: it opens the top bar's New Card, as that
// button does. It leaves a key alone while someone is typing, and while Help, a
// card's menu, a dialog or the lightbox is in front. With the quick menu open
// the menu gives way (one top bar popover is open at a time).

import { useEffect, useEffectEvent } from "react";
import { useOrbit } from "../orbit/context.tsx";

/** Where a key press is typing: a field, a menu's search, an editor. The shortcut leaves those alone. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLInputElement) return !["button", "checkbox", "radio", "range", "color", "file", "submit", "reset", "image"].includes(target.type);
  return Boolean(target.closest('textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]'));
}

export function useNewCardKey(): void {
  const app = useOrbit();
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "n" && event.key !== "N") return;
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.repeat || event.isComposing) return;
    if (isTyping(event.target)) return;
    const ui = app.ui.getState();
    if (ui.helpOpen || ui.cardMenu || document.querySelector("dialog[open], .attachment-lightbox-panel")) return;
    event.preventDefault();
    // Already open: its title field gets the key, and what was typed in the form stays.
    if (ui.popover === "create") document.getElementById("createTicketTitle")?.focus();
    else app.openCreate("");
  });
  useEffect(() => {
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}
