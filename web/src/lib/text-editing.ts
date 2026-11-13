import type { KeyboardEvent } from "react";
import { flushSync } from "react-dom";

// Tab and Shift+Tab in a textarea indent and outdent the selected lines, as
// in a code editor, instead of leaving the field.

const DEFAULT_INDENT = "\t";

function clampIndex(value: string, index: number): number {
  const n = index;
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(value.length, n));
}

function lineStartFor(value: string, index: number): number {
  return value.lastIndexOf("\n", Math.max(0, index - 1)) + 1;
}

function selectedLineRange(value: string, selectionStart: number, selectionEnd: number): { lineStart: number; lineEnd: number } {
  const lineStart = lineStartFor(value, selectionStart);
  const effectiveEnd =
    selectionEnd > selectionStart && value[selectionEnd - 1] === "\n"
      ? selectionEnd - 1
      : selectionEnd;
  const nextBreak = value.indexOf("\n", Math.max(lineStart, effectiveEnd));
  return {
    lineStart,
    lineEnd: nextBreak === -1 ? value.length : nextBreak,
  };
}

function lineStartsForBlock(block: string, lineStart: number): number[] {
  const starts: number[] = [];
  let cursor = lineStart;
  for (const line of block.split("\n")) {
    starts.push(cursor);
    cursor += line.length + 1;
  }
  return starts;
}

function leadingOutdentWidth(line: string): number {
  if (line.startsWith("\t")) return 1;
  const spaces = line.match(/^ {1,2}/)?.[0] || "";
  return spaces.length;
}

function adjustmentBeforePosition(position: number, lineStarts: number[], widths: number[]): number {
  let total = 0;
  for (let i = 0; i < lineStarts.length; i += 1) {
    const start = lineStarts[i] ?? 0;
    if (position <= start) continue;
    total += Math.min(widths[i] ?? 0, position - start);
  }
  return total;
}

export interface Indented {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  handled: boolean;
}

export function applyTextareaIndentation({
  value = "",
  selectionStart = 0,
  selectionEnd = selectionStart,
  shiftKey = false,
  indent = DEFAULT_INDENT,
}: { value?: string; selectionStart?: number; selectionEnd?: number; shiftKey?: boolean; indent?: string } = {}): Indented {
  const source = value;
  const start = clampIndex(source, selectionStart);
  const end = clampIndex(source, selectionEnd);
  const first = Math.min(start, end);
  const last = Math.max(start, end);
  const indentText = indent || DEFAULT_INDENT;

  if (!shiftKey && first === last) {
    const nextValue = `${source.slice(0, first)}${indentText}${source.slice(last)}`;
    const nextCaret = first + indentText.length;
    return {
      value: nextValue,
      selectionStart: nextCaret,
      selectionEnd: nextCaret,
      handled: true,
    };
  }

  const { lineStart, lineEnd } = selectedLineRange(source, first, last);
  const block = source.slice(lineStart, lineEnd);
  const lines = block.split("\n");
  const lineStarts = lineStartsForBlock(block, lineStart);

  if (!shiftKey) {
    const widths = lines.map(() => indentText.length);
    const nextBlock = lines.map((line) => `${indentText}${line}`).join("\n");
    const selectionStartDelta = adjustmentBeforePosition(first, lineStarts, widths);
    const selectionEndDelta = adjustmentBeforePosition(last, lineStarts, widths);
    return {
      value: `${source.slice(0, lineStart)}${nextBlock}${source.slice(lineEnd)}`,
      selectionStart: first + selectionStartDelta,
      selectionEnd: last + selectionEndDelta,
      handled: true,
    };
  }

  const widths = lines.map(leadingOutdentWidth);
  const nextBlock = lines
    .map((line, index) => line.slice(widths[index] ?? 0))
    .join("\n");
  const selectionStartDelta = adjustmentBeforePosition(first, lineStarts, widths);
  const selectionEndDelta = adjustmentBeforePosition(last, lineStarts, widths);
  return {
    value: `${source.slice(0, lineStart)}${nextBlock}${source.slice(lineEnd)}`,
    selectionStart: first - selectionStartDelta,
    selectionEnd: last - selectionEndDelta,
    handled: true,
  };
}


/**
 * Tab in a textarea: indent or outdent through `setValue` (the field's draft),
 * then put the selection where the text moved. Returns whether it handled the key.
 */
export function indentOnTab(event: KeyboardEvent<HTMLTextAreaElement>, setValue: (value: string) => void): boolean {
  if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return false;
  event.preventDefault();
  const textarea = event.currentTarget;
  const next = applyTextareaIndentation({ value: textarea.value, selectionStart: textarea.selectionStart, selectionEnd: textarea.selectionEnd, shiftKey: event.shiftKey });
  flushSync(() => setValue(next.value));
  textarea.setSelectionRange(next.selectionStart, next.selectionEnd);
  return next.handled;
}
