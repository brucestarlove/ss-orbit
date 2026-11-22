// A select of Orbit's own: closed it looks like the app's select fields; open,
// its list is the card menu's surface with the card menu's items. The browser's
// native list ignores Orbit's look (and on a Mac is the system's grey one), so
// this draws its own. It follows the select-only combobox pattern: the field
// is the combobox and keeps focus, the list is a listbox whose active option
// is named by aria-activedescendant. The list lives in the top layer (the
// Popover API), so a dialog's edges neither clip it nor make it inert, and it
// is placed from the field's rectangle: below it, or above when there is no
// room below.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useOutsideClick } from "./outside.ts";

export interface DropdownOption {
  value: string;
  label: string;
}

interface DropdownProps {
  id: string;
  /** The id of the label that names the field. */
  labelledBy: string;
  options: readonly DropdownOption[];
  /** The chosen option's value. */
  value: string;
  onChange: (value: string) => void;
  /** Shown while there is nothing to choose from (the field is disabled then). */
  placeholder: string;
  disabled?: boolean;
}

/** The closest the list comes to the screen's edge. */
const MARGIN = 8;
/** The space between the field and its list. */
const GAP = 6;
/** How long a pause ends the letters typed so far. */
const TYPE_AHEAD_MS = 700;

/** Puts the list under the field (or over it when there is no room below), at least as wide as the field and inside the screen. */
function place(field: HTMLElement, list: HTMLElement): void {
  const rect = field.getBoundingClientRect();
  const width = document.documentElement.clientWidth;
  const height = document.documentElement.clientHeight;
  list.style.minWidth = `${rect.width}px`;
  list.style.maxWidth = `${Math.max(0, width - MARGIN * 2)}px`;
  list.style.maxHeight = "";
  const box = list.getBoundingClientRect();
  const below = height - rect.bottom - GAP - MARGIN;
  const above = rect.top - GAP - MARGIN;
  const down = box.height <= below || below >= above;
  const room = Math.max(0, down ? below : above);
  list.style.maxHeight = `${room}px`;
  const shown = Math.min(box.height, room);
  const left = Math.min(Math.max(MARGIN, rect.left), Math.max(MARGIN, width - box.width - MARGIN));
  list.style.left = `${left}px`;
  list.style.top = `${down ? rect.bottom + GAP : rect.top - GAP - shown}px`;
}

const isLetter = (event: KeyboardEvent): boolean => event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;

export function Dropdown({ id, labelledBy, options, value, onChange, placeholder, disabled }: DropdownProps) {
  const field = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const selected = options.findIndex((option) => option.value === value);
  const off = disabled === true || options.length === 0;
  const shown = open && !off;
  const listId = `${id}-list`;
  const optionId = (index: number): string => `${id}-option-${index}`;

  useLayoutEffect(() => {
    const el = list.current;
    const anchor = field.current;
    if (!shown || !el || !anchor) return;
    const native = typeof el.showPopover === "function";
    if (native) el.showPopover();
    place(anchor, el);
    return () => {
      if (native) el.hidePopover();
    };
  }, [shown]);

  // The active option stays in view as the keys move through a long list.
  useLayoutEffect(() => {
    const el = list.current;
    const row = shown && el ? el.children[active] : null;
    if (!el || !(row instanceof HTMLElement)) return;
    if (row.offsetTop - MARGIN < el.scrollTop) el.scrollTop = row.offsetTop - MARGIN;
    else if (row.offsetTop + row.offsetHeight + MARGIN > el.scrollTop + el.clientHeight) el.scrollTop = row.offsetTop + row.offsetHeight + MARGIN - el.clientHeight;
  }, [shown, active]);

  // The list is placed from where the field was when it opened.
  useEffect(() => {
    if (!shown) return;
    const controller = new AbortController();
    const { signal } = controller;
    const close = (): void => setOpen(false);
    addEventListener("resize", close, { signal });
    document.addEventListener("scroll", (event) => {
      if (!(event.target instanceof Node && list.current?.contains(event.target))) close();
    }, { signal, capture: true, passive: true });
    return () => controller.abort();
  }, [shown]);

  useOutsideClick((target) => Boolean(target && (field.current?.contains(target) || list.current?.contains(target))), () => setOpen(false), shown);

  const openAt = (index: number): void => {
    setActive(index);
    setOpen(true);
  };
  const choose = (index: number): void => {
    const option = options[index];
    if (option) onChange(option.value);
    setOpen(false);
  };

  /** The next option whose label starts with the letters typed (a repeated letter steps through the options with that letter), or -1. */
  const jump = (event: KeyboardEvent): number => {
    const before = typed.current;
    const text = (event.timeStamp - before.at > TYPE_AHEAD_MS ? "" : before.text) + event.key.toLowerCase();
    typed.current = { text, at: event.timeStamp };
    const first = text[0] ?? "";
    const repeated = text.replaceAll(first, "") === "";
    const needle = repeated ? first : text;
    const from = shown ? active : Math.max(selected, 0);
    const start = needle.length === 1 ? from + 1 : from;
    for (let step = 0; step < options.length; step += 1) {
      const index = (start + step) % options.length;
      if (options[index]?.label.toLowerCase().startsWith(needle)) return index;
    }
    return -1;
  };

  const keyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (off) return;
    const last = options.length - 1;
    const key = event.key;
    // A space inside letters typed a moment ago is part of the word (a lane called "In Progress").
    const spelling = key === " " && typed.current.text !== "" && event.timeStamp - typed.current.at <= TYPE_AHEAD_MS;
    // Any other key ends the word: a letter after Enter starts a new one.
    const typing = key === " " ? spelling : isLetter(event);
    if (!typing) typed.current = { text: "", at: 0 };
    if (!shown) {
      if (key === "ArrowDown" || key === "ArrowUp" || key === "Enter" || (key === " " && !spelling)) {
        event.preventDefault();
        openAt(Math.max(selected, 0));
      } else if (key === "Home" || key === "End") {
        event.preventDefault();
        openAt(key === "Home" ? 0 : last);
      } else if (typing) {
        event.preventDefault();
        const index = jump(event);
        if (index >= 0) openAt(index);
      }
      return;
    }
    const move = (to: number): void => {
      event.preventDefault();
      setActive(Math.min(Math.max(to, 0), last));
    };
    if (key === "Escape") {
      // Closing the list is all Escape does here: the dialog around it stays open.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (key === "ArrowUp" && event.altKey) {
      event.preventDefault();
      choose(active);
    } else if (key === "ArrowDown") move(active + 1);
    else if (key === "ArrowUp") move(active - 1);
    else if (key === "PageDown") move(active + 10);
    else if (key === "PageUp") move(active - 10);
    else if (key === "Home") move(0);
    else if (key === "End") move(last);
    else if (key === "Enter" || (key === " " && !spelling)) {
      event.preventDefault();
      choose(active);
    } else if (key === "Tab") {
      // Tab chooses and moves on, as it does from a native select.
      choose(active);
    } else if (typing) {
      event.preventDefault();
      const index = jump(event);
      if (index >= 0) setActive(index);
    }
  };

  const label = options[selected]?.label;
  return (
    <>
      <div
        ref={field}
        id={id}
        className={`dropdown-trigger${label === undefined ? " is-placeholder" : ""}`}
        role="combobox"
        tabIndex={off ? -1 : 0}
        aria-haspopup="listbox"
        aria-expanded={shown}
        aria-controls={listId}
        aria-activedescendant={shown ? optionId(active) : undefined}
        aria-labelledby={labelledBy}
        aria-disabled={off ? true : undefined}
        onClick={() => {
          if (off) return;
          if (shown) setOpen(false);
          else openAt(Math.max(selected, 0));
        }}
        onKeyDown={keyDown}
        onBlur={() => setOpen(false)}
      >
        <span className="dropdown-value">{off || label === undefined ? placeholder : label}</span>
      </div>
      {/* The card menu's surface, so the two never drift apart. A press keeps focus on the field. */}
      <div ref={list} id={listId} className={`dropdown-list card-action-submenu${shown ? " is-open" : ""}`} role="listbox" aria-labelledby={labelledBy} popover="manual" onMouseDown={(event) => event.preventDefault()}>
        {options.map((option, index) => (
          <button
            key={option.value}
            type="button"
            id={optionId(index)}
            className={`card-action-button dropdown-option${index === active ? " arc-ring is-active" : ""}`}
            role="option"
            tabIndex={-1}
            data-no-arc=""
            aria-selected={index === selected}
            onPointerMove={() => {
              if (index !== active) setActive(index);
            }}
            onClick={() => choose(index)}
          >
            <span className="card-action-check" aria-hidden="true">
              {index === selected ? "✓" : ""}
            </span>
            <span className="card-action-label">{option.label}</span>
          </button>
        ))}
      </div>
    </>
  );
}
