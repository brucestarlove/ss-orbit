// An inline editor: a field's text, shown as itself until someone clicks or
// presses Enter on it, then an input or textarea in its place. The draft is
// seeded once, when editing starts, so a live change to the field never
// overwrites what someone is typing; it shows when they leave. Blur or Enter
// saves (Cmd/Ctrl+Enter in a textarea), Escape cancels, and Tab indents in a
// textarea. What was saved shows (`shown`) as soon as the editor closes, not
// after the server answers; a refused save shows the old text again.

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { indentOnTab } from "../lib/text-editing.ts";
import { toast } from "./toast.ts";

/** Where in `node`'s text a click landed, so the caret goes there. */
function offsetFromPoint(node: Element, x: number, y: number, max: number): number | null {
  let range: Range | null = null;
  const doc = document as Omit<Document, "caretPositionFromPoint"> & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  if (doc.caretPositionFromPoint) {
    const position = doc.caretPositionFromPoint(x, y);
    if (position?.offsetNode && (position.offsetNode === node || node.contains(position.offsetNode))) {
      range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(position.offsetNode, position.offset);
    }
    // WebKit before Safari 18 has only caretRangeFromPoint.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
  } else if (typeof document.caretRangeFromPoint === "function") {
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    const caret = document.caretRangeFromPoint(x, y);
    if (caret?.startContainer && (caret.startContainer === node || node.contains(caret.startContainer))) {
      range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(caret.startContainer, caret.startOffset);
    }
  }
  if (!range) return null;
  return Math.max(0, Math.min(max, range.toString().length));
}

export interface InlineEditStart {
  /**
   * Start editing. A click on the field passes its event, so the caret lands
   * where it pointed; a control beside the field passes the field as `field`,
   * so the editor takes the field's place and height.
   */
  start: (event?: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, field?: HTMLElement | null) => void;
}

export interface InlineEditOptions {
  /** The saved text. */
  value: string;
  /** Names the field being edited (data-editing-field). */
  fieldName: string;
  multiline?: boolean;
  ariaLabel?: string;
  /** Said when the edit would leave the field empty; nothing is saved. */
  emptyMessage?: string;
  /** Saves a changed value (raw for a textarea, trimmed for an input). */
  onCommit: (next: string) => Promise<void> | void;
  /** Told when editing starts and ends. */
  onEditingChange?: (editing: boolean) => void;
}

interface Editing {
  draft: string;
  initial: string;
  minHeight: number;
}

interface Placement {
  caret: number | null;
  scroll: { container: HTMLElement; top: number; nodeTop: number } | null;
}

/**
 * The editor while editing (else null) and `start`, for the field's own
 * element to call on a click or Enter: `edit.editor ?? <div onClick={edit.start}>…</div>`.
 */
export function useInlineEdit({ value, fieldName, multiline: lines, ariaLabel, emptyMessage, onCommit, onEditingChange }: InlineEditOptions): InlineEditStart & { editor: ReactNode; editing: boolean; shown: string } {
  // Defaults go in the body: the React Compiler skips a hook with defaults in its parameters.
  const multiline = lines ?? true;
  const [editing, setEditing] = useState<Editing | null>(null);
  // The text on its way to the server, shown in the field's place until the save settles.
  const [saving, setSaving] = useState<string | null>(null);
  const shown = saving ?? value;
  const editor = useRef<(HTMLTextAreaElement & HTMLInputElement) | null>(null);
  const done = useRef(false);
  const pending = useRef<Placement | null>(null);

  const start = (event?: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, field?: HTMLElement | null): void => {
    if (editing) return;
    const node = field ?? event?.currentTarget ?? null;
    let caret: number | null = null;
    let minHeight = 0;
    let scroll: Placement["scroll"] = null;
    if (multiline && node) {
      if (!field && event && "clientX" in event) caret = offsetFromPoint(node, event.clientX, event.clientY, shown.length);
      minHeight = Math.ceil(node.getBoundingClientRect().height);
      const container = node.closest<HTMLElement>(".drawer-inner");
      if (container) scroll = { container, top: container.scrollTop, nodeTop: node.getBoundingClientRect().top };
    }
    done.current = false;
    pending.current = { caret, scroll };
    setEditing({ draft: shown, initial: shown, minHeight });
    onEditingChange?.(true);
  };

  const editingNow = editing !== null;
  /** Puts focus, the caret and the scroll where the click was, once the editor is in the page. */
  const placeEditor = (el: (HTMLTextAreaElement & HTMLInputElement) | null): void => {
    editor.current = el;
    const place = pending.current;
    if (!el || !place) return;
    pending.current = null;
    el.focus({ preventScroll: true });
    if (!multiline) {
      el.select();
      return;
    }
    el.setSelectionRange(place.caret ?? 0, place.caret ?? 0);
    const scroll = place.scroll;
    if (scroll) {
      const next = scroll.container.scrollTop + (el.getBoundingClientRect().top - scroll.nodeTop);
      scroll.container.scrollTop = Number.isFinite(next) ? Math.max(0, next) : scroll.top;
    }
  };

  // Some surfaces aren't focusable, so a press on them doesn't blur the editor in every browser.
  useEffect(() => {
    if (!editingNow) return;
    const down = (event: PointerEvent): void => {
      const el = editor.current;
      if (el && event.target instanceof Node && !el.contains(event.target)) el.blur();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [editingNow]);

  const finish = (): void => {
    done.current = true;
    setEditing(null);
    onEditingChange?.(false);
  };

  const commit = async (): Promise<void> => {
    if (!editing || done.current) return;
    const next = multiline ? editing.draft : editing.draft.trim();
    finish();
    if (next === editing.initial) return;
    if (emptyMessage && !next.trim()) {
      toast.warning(emptyMessage);
      return;
    }
    setSaving(next);
    const settle = (): void => setSaving(null);
    await Promise.resolve(onCommit(next)).then(settle, (error: unknown) => {
      settle();
      throw error;
    });
  };

  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement & HTMLInputElement>): void => {
    if (multiline && indentOnTab(event, (draft) => setEditing((e) => (e ? { ...e, draft } : e)))) return;
    if (event.key === "Escape") {
      // Escape cancels the edit only, not the drawer around it.
      event.preventDefault();
      event.stopPropagation();
      if (!done.current) finish();
      return;
    }
    if (event.key === "Enter" && (!multiline || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void commit();
    }
  };

  if (editing) {
    const change = (draft: string): void => setEditing((e) => (e ? { ...e, draft } : e));
    const editorNode = multiline ? (
      <textarea
        ref={placeEditor}
        className="inline-desc-editor"
        value={editing.draft}
        data-editing-field={fieldName}
        aria-label={ariaLabel}
        rows={Math.max(3, editing.initial.split("\n").length + 1)}
        style={editing.minHeight ? { minHeight: `${editing.minHeight}px` } : undefined}
        onChange={(event) => change(event.currentTarget.value)}
        onBlur={() => void commit()}
        onKeyDown={keyDown}
      />
    ) : (
      <input
        ref={placeEditor}
        className="inline-title-editor"
        type="text"
        maxLength={500}
        autoComplete="off"
        spellCheck
        value={editing.draft}
        data-editing-field={fieldName}
        aria-label={ariaLabel}
        onChange={(event) => change(event.currentTarget.value)}
        onBlur={() => void commit()}
        onKeyDown={keyDown}
      />
    );
    return { editor: editorNode, editing: true, start, shown };
  }
  return { editor: null, editing: false, start, shown };
}
